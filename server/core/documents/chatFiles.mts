/**
 * The files a chat holds, and the two tools that read them back on demand.
 *
 * A file attached to a chat is read in full in the turn it arrives. On a model
 * that takes tools, later turns do not send it again: the history carries a
 * one-line stub where it was attached and the turn lists the files once
 * ("Files in this conversation", chatFilesPrompt.mts). When a question needs
 * a file, the model calls
 *   read_file  { name, pages?: "3-5", query?: "..." }  a page range, the pages
 *              that best match a question (passageRanking.mts), or the start
 *   view_image { name }                                 an earlier image, added
 *              to this turn only
 * A model without tools keeps the old replay (core/agentRuntime/historyHydrator.js).
 *
 * Scope: only the attachments of the conversation the turn belongs to. The
 * list is built per turn from the conversation's own messages; a storage key
 * is honoured only when it came from the stored conversation (a persisted
 * sidecar) or sits under the asking person's own users/<id>/ prefix, the same
 * rule the hydrator signs image URLs by. A key sent in a request body for
 * someone else's file is never read.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import { pagesOf, bodyOf, countPageMarks, parsePageRange, BLOCK_CHARS, type FilePage } from './pageMarks.mts';
import { rankPages } from './passageRanking.mts';

const nodeRequire = createRequire(import.meta.url);
const { isPersistedSidecar } = nodeRequire('../conversation/historyMerge') as { isPersistedSidecar: (att: unknown) => boolean };

export const READ_FILE_TOOL_NAME = 'read_file';
export const VIEW_IMAGE_TOOL_NAME = 'view_image';
/** The earlier name of read_file: still recognised in stored agent histories. */
export const LEGACY_READ_TOOL_NAME = 'read_attachment';
export const CHAT_FILE_TOOL_NAMES: ReadonlySet<string> = new Set([READ_FILE_TOOL_NAME, VIEW_IMAGE_TOOL_NAME, LEGACY_READ_TOOL_NAME]);

/** Characters one read_file call returns at most. 0 = no limit. */
const READ_MAX_CHARS = envInt('CHAT_FILE_READ_MAX_CHARS', 40_000, { min: 0 });
/** Pages a query answer holds at most. */
const MAX_QUERY_PAGES = 4;
/** Names the tools list for the model, at most. */
const MAX_LISTED = 50;
/** The marker the tiered store leaves where the middle of a long text was cut out (extractedTextStore.js). */
const MIDDLE_LEFT_OUT = '[…middle of ';
/** Characters of the one-line gist. */
const GIST_CHARS = 110;

export type ChatFileKind = 'pdf' | 'document' | 'spreadsheet' | 'presentation' | 'text' | 'image' | 'file';
/** readable: all of it can be read back; partly: only its start and end; unavailable: nothing. */
export type ChatFileState = 'readable' | 'partly' | 'unavailable';

export interface ChatFile {
    name: string;
    kind: ChatFileKind;
    state: ChatFileState;
    /** Storage key of the full extracted text, when the reader may use it. */
    extractionKey?: string;
    /** What the conversation kept inline (the whole text, or its start and end). */
    text?: string;
    /** An image's storage key, when the reader may have it signed. */
    storageKey?: string;
    /** An image kept inline (storage was down when it was attached). */
    inlineImage?: string;
    pages?: number;
    chars?: number;
    /** The first line of the text, for the list of files. */
    gist?: string;
}

interface SidecarLike {
    name?: unknown;
    type?: unknown;
    extractionKey?: unknown;
    extractedText?: unknown;
    storageKey?: unknown;
    url?: unknown;
    content?: unknown;
    chars?: unknown;
    read?: { state?: unknown, pages?: unknown } | null;
}

interface MessageLike {
    attachments?: unknown;
}

/**
 * Whether this person may read a storage key: one from the stored
 * conversation, or one under their own prefix.
 */
export function mayReadKey(key: unknown, userId: string | null | undefined, persisted: boolean): key is string {
    if (typeof key !== 'string' || !key) return false;
    if (persisted) return true;
    return !!userId && key.startsWith(`users/${userId}/`);
}

/** Per kind, in order: parts of the type, and name endings, that say it. */
const KIND_RULES: Array<{ kind: ChatFileKind, types: string[], ends: string[] }> = [
    { kind: 'image', types: ['image/'], ends: [] },
    { kind: 'pdf', types: ['pdf'], ends: ['.pdf'] },
    { kind: 'presentation', types: ['presentationml'], ends: ['.pptx'] },
    { kind: 'spreadsheet', types: ['spreadsheet', 'excel', 'csv'], ends: ['.xlsx', '.xls', '.csv'] },
    { kind: 'document', types: ['wordprocessingml', 'msword', 'opendocument.text'], ends: ['.docx', '.odt'] },
    { kind: 'text', types: ['text/', 'google-drive', 'gmail'], ends: ['.txt', '.md'] },
];

/** What kind of file a sidecar is, from its type and name. */
export function kindOf(type: unknown, name: string): ChatFileKind {
    const t = typeof type === 'string' ? type.toLowerCase() : '';
    const n = name.toLowerCase();
    const rule = KIND_RULES.find(r => r.types.some(x => t.includes(x)) || r.ends.some(e => n.endsWith(e)));
    return rule ? rule.kind : 'file';
}

/** The first line of a file's text worth showing, cut to one short line. */
export function gistOf(text: string): string | undefined {
    for (const raw of bodyOf(text).split('\n')) {
        const line = raw.trim();
        if (!line || line === '---' || (line.startsWith('[') && line.endsWith(']'))) continue;
        let letters = 0;
        for (const ch of line) if (ch.toLowerCase() !== ch.toUpperCase()) letters++;
        if (letters < 3) continue;
        const flat = line.split(/\s+/).join(' ');
        return flat.length > GIST_CHARS ? `${flat.slice(0, GIST_CHARS - 1)}…` : flat;
    }
    return undefined;
}

/** Whether a sidecar carries anything beyond its name and type (hydrator's hasSidecar rule). */
function hasSidecar(att: SidecarLike): boolean {
    return !!(att.extractedText || att.extractionKey || att.url || att.storageKey || att.content);
}

/** An image sidecar as a file: readable while its picture can be signed or is kept inline. */
function imageFileOf(att: SidecarLike, name: string, persisted: boolean, userId: string | null | undefined): ChatFile {
    const file: ChatFile = { name, kind: 'image', state: 'unavailable' };
    if (mayReadKey(att.storageKey, userId, persisted)) file.storageKey = att.storageKey;
    else if (typeof att.content === 'string' && att.content.startsWith('data:image/')) file.inlineImage = att.content;
    if (file.storageKey || file.inlineImage) file.state = 'readable';
    return file;
}

/** The state of a text file: what can be read back of it now. */
function textStateOf(file: ChatFile, readState: unknown): ChatFileState {
    if (readState === 'unreadable' || readState === 'pictures') return 'unavailable';
    if (file.extractionKey) return 'readable';
    if (!file.text) return 'unavailable';
    return file.text.includes(MIDDLE_LEFT_OUT) ? 'partly' : 'readable';
}

/** Pages and size, from the sidecar when it says, else from a complete inline text. */
function sizeOf(file: ChatFile, att: SidecarLike): Pick<ChatFile, 'pages' | 'chars'> {
    const out: Pick<ChatFile, 'pages' | 'chars'> = {};
    const pages = att.read && typeof att.read === 'object' ? att.read.pages : undefined;
    if (typeof pages === 'number' && pages > 0) out.pages = pages;
    if (typeof att.chars === 'number' && att.chars > 0) out.chars = att.chars;
    const complete = file.text && !file.extractionKey && !file.text.includes(MIDDLE_LEFT_OUT);
    if (complete && file.text) {
        if (!out.pages && countPageMarks(file.text) > 0) out.pages = countPageMarks(file.text);
        if (!out.chars) out.chars = bodyOf(file.text).length;
    }
    return out;
}

/** A file with text (anything but an image). */
function textFileOf(att: SidecarLike, name: string, kind: ChatFileKind, persisted: boolean, userId: string | null | undefined): ChatFile {
    const file: ChatFile = { name, kind, state: 'unavailable' };
    if (mayReadKey(att.extractionKey, userId, persisted)) file.extractionKey = att.extractionKey;
    if (typeof att.extractedText === 'string' && att.extractedText) file.text = att.extractedText;
    file.state = textStateOf(file, att.read && typeof att.read === 'object' ? att.read.state : null);
    Object.assign(file, sizeOf(file, att));
    const gist = file.state !== 'unavailable' && file.text ? gistOf(file.text) : undefined;
    if (gist) file.gist = gist;
    return file;
}

/** One sidecar as a file of the conversation, or null (nothing ever reached the server). */
function chatFileOf(att: SidecarLike | null | undefined, userId: string | null | undefined, trusted: boolean): ChatFile | null {
    if (!att || typeof att !== 'object' || typeof att.name !== 'string' || !att.name || !hasSidecar(att)) return null;
    const persisted = trusted || isPersistedSidecar(att);
    const kind = kindOf(att.type, att.name);
    return kind === 'image' ? imageFileOf(att, att.name, persisted, userId) : textFileOf(att, att.name, kind, persisted, userId);
}

/**
 * The files of a conversation, oldest first (a name attached twice is there
 * twice; the readers take the latest). `trusted`: the messages are the stored
 * rows themselves (the agent runtime reads its conversation row), so every
 * sidecar counts as persisted.
 */
export function collectChatFiles(messages: unknown, userId: string | null | undefined, { trusted = false }: { trusted?: boolean } = {}): ChatFile[] {
    const files: ChatFile[] = [];
    for (const msg of Array.isArray(messages) ? messages as MessageLike[] : []) {
        const atts = msg && Array.isArray(msg.attachments) ? msg.attachments as SidecarLike[] : [];
        for (const att of atts) {
            const file = chatFileOf(att, userId, trusted);
            if (file) files.push(file);
        }
    }
    return files;
}

/** Each name once, the latest copy, oldest first, at most MAX_LISTED. */
export function latestFiles(files: ChatFile[]): ChatFile[] {
    const byName = new Map<string, ChatFile>();
    for (const f of files) {
        byName.delete(f.name.toLowerCase());
        byName.set(f.name.toLowerCase(), f);
    }
    return [...byName.values()].slice(-MAX_LISTED);
}

const isImage = (f: ChatFile) => f.kind === 'image';

/*
 * The two definitions name no files: the list of files rides the volatile
 * prompt (chatFilesPrompt.mts), so the tool definitions, which sit in front of
 * the cached prefix, stay byte-identical when a file is added. The executors
 * check the name against the conversation's own files.
 */

/** The read_file definition. */
export function readFileTool() {
    return {
        type: 'function',
        function: {
            name: READ_FILE_TOOL_NAME,
            description: 'Read a file that was attached earlier in THIS conversation (see "Files in this conversation"). Its content is not repeated in later messages, so call this whenever a question needs it. Pass `pages` for a page range such as "3-5", or `query` (a word, name, number, clause or short question) for the pages that best match, or neither for the start. A long answer says where to continue. Never ask the person to attach the file again before trying this.',
            parameters: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'The file name, exactly as listed under "Files in this conversation".' },
                    pages: { type: 'string', description: 'Optional: the pages to read, e.g. "15" or "3-5".' },
                    query: { type: 'string', description: 'Optional: what to look for. Returns the best-matching pages.' },
                },
                required: ['name'],
            },
        },
    };
}

/** The view_image definition. */
export function viewImageTool() {
    return {
        type: 'function',
        function: {
            name: VIEW_IMAGE_TOOL_NAME,
            description: 'Look again at an image that was attached earlier in THIS conversation (see "Files in this conversation"). Earlier images are not resent with every message; this adds the image to the current turn only.',
            parameters: {
                type: 'object',
                properties: { name: { type: 'string', description: 'The image name, exactly as listed under "Files in this conversation".' } },
                required: ['name'],
            },
        },
    };
}

/**
 * The tools a turn offers for its earlier files: read_file when there is a
 * file with text, view_image when there is an image and the model sees images.
 */
export function chatFileTools(files: ChatFile[], { vision = false }: { vision?: boolean } = {}) {
    const latest = latestFiles(files);
    const tools = [];
    if (latest.some(f => !isImage(f))) tools.push(readFileTool());
    if (vision && latest.some(f => isImage(f) && f.state === 'readable')) tools.push(viewImageTool());
    return tools;
}

/** The most recent file with this name (case-insensitive). */
function findFile(files: ChatFile[], name: string): ChatFile | null {
    const wanted = name.trim().toLowerCase();
    for (let i = files.length - 1; i >= 0; i--) {
        if (files[i].name.toLowerCase() === wanted) return files[i];
    }
    return null;
}

/** What one read_file call returns: an error, or (part of) the file. */
export interface ReadFileResult {
    error?: string;
    files?: string[];
    name?: string;
    unit?: 'page' | 'part';
    totalPages?: number;
    pages?: string;
    text?: string;
    matches?: number;
    passages?: Array<{ page: number, text: string }>;
    nextPage?: number | null;
    note?: string;
}

export interface ReadFileDeps {
    load?: (key: string) => Promise<string | null>;
    /** The per-call cap in characters (0 = none); the env setting by default. */
    maxChars?: number;
}

/**
 * The text a file can be read from: the stored full text, else what the
 * conversation kept inline (then `complete` says whether that is all of it).
 */
async function textOfFile(file: ChatFile, deps: ReadFileDeps): Promise<{ text: string, complete: boolean }> {
    if (file.extractionKey) {
        const load = deps.load || nodeRequire('./extractedTextStore').loadExtractedTextCached as (key: string) => Promise<string | null>;
        let full: string | null = null;
        try { full = await load(file.extractionKey); } catch { full = null; }
        if (typeof full === 'string') return { text: full, complete: true };
    }
    const text = file.text || '';
    return { text, complete: !text.includes(MIDDLE_LEFT_OUT) };
}

/** A page with its label, as the model reads it. */
const labelled = (p: FilePage, unit: 'page' | 'part') => `[${unit === 'page' ? 'Page' : 'Part'} ${p.page}]\n${p.text}`;

/** "3" or "3-5". */
const rangeText = (from: number, to: number) => (from === to ? String(from) : `${from}-${to}`);

/**
 * Whole pages from `list` while they fit the cap; a first page larger than the
 * cap is cut. `next` is the page to continue at.
 */
function takePages(list: FilePage[], cap: number): { taken: FilePage[], next: number | null, cut: boolean } {
    const taken: FilePage[] = [];
    let used = 0;
    for (const p of list) {
        const size = p.text.length + 12;
        if (cap > 0 && used + size > cap) {
            if (taken.length > 0) return { taken, next: p.page, cut: false };
            return { taken: [{ page: p.page, text: p.text.slice(0, Math.max(0, cap - 12)) }], next: p.page + 1, cut: true };
        }
        taken.push(p);
        used += size;
    }
    return { taken, next: null, cut: false };
}

/** A page range, or the start when no range was asked for. */
function readRange(pages: FilePage[], unit: 'page' | 'part', rawPages: unknown, cap: number): ReadFileResult {
    const last = pages[pages.length - 1].page;
    const range = isBlank(rawPages) ? { from: pages[0].page, to: last } : parsePageRange(rawPages);
    if (!range) return { error: `"${String(rawPages)}" is not a page range. Pass pages like "15" or "3-5".` };
    const inRange = pages.filter(p => p.page >= range.from && p.page <= range.to);
    if (inRange.length === 0) return { error: `There is no ${unit} ${range.from}: this file has ${pages.length} ${unit}s.` };
    const { taken, next, cut } = takePages(inRange, cap);
    const nextPage = next !== null && next <= Math.min(range.to, last) ? next : null;
    const out: ReadFileResult = {
        pages: rangeText(taken[0].page, taken[taken.length - 1].page),
        text: taken.map(p => labelled(p, unit)).join('\n\n'),
        nextPage,
    };
    if (cut) out.note = `${unit === 'page' ? 'Page' : 'Part'} ${taken[0].page} is longer than one read; only its start is here.`;
    else if (nextPage !== null) out.note = `Continue at ${unit} ${nextPage}: call read_file with pages "${nextPage}-${Math.min(range.to, last)}".`;
    return out;
}

/** The pages that best match a query, in document order. */
function readQuery(pages: FilePage[], unit: 'page' | 'part', query: string, cap: number): ReadFileResult {
    const ranked = rankPages(pages, query);
    if (ranked.length === 0) {
        return { matches: 0, note: `Nothing in this file matches "${query}". Read it by pages instead (it has ${pages.length} ${unit}s).` };
    }
    const best = ranked.slice(0, MAX_QUERY_PAGES).sort((a, b) => a.page - b.page);
    const { taken } = takePages(best, cap);
    const out: ReadFileResult = { matches: ranked.length, passages: taken.map(p => ({ page: p.page, text: p.text })) };
    if (ranked.length > taken.length) out.note = `${ranked.length} ${unit}s match; these are the best. Ask a narrower query or read by pages for more.`;
    return out;
}

/** Notes about the file itself, ahead of what was read. */
function fileNotes(unit: 'page' | 'part', complete: boolean): string[] {
    const notes: string[] = [];
    if (unit === 'part') notes.push(`This file has no page numbers of its own: it is read in parts of about ${BLOCK_CHARS.toLocaleString('en-US')} characters, and \`pages\` counts those parts.`);
    if (!complete) notes.push('Only the start and the end of this file were kept; the middle is not available.');
    return notes;
}

const isBlank = (v: unknown) => v === undefined || v === null || v === '';

/** The file a read_file call names, or the error to answer with. */
function fileToRead(list: ChatFile[], rawName: unknown): ChatFile | ReadFileResult {
    if (list.length === 0) return { error: 'No files were attached earlier in this conversation.' };
    const name = typeof rawName === 'string' ? rawName : '';
    const file = name ? findFile(list, name) : null;
    if (!file) return { error: `There is no file called "${name}" in this conversation.`, files: latestFiles(list).map(f => f.name) };
    if (file.kind === 'image') return { error: `"${file.name}" is an image: call ${VIEW_IMAGE_TOOL_NAME} to look at it.` };
    if (file.state === 'unavailable') return { error: `The content of "${file.name}" could not be kept, so it cannot be read again. Say so to the person.` };
    return file;
}

/**
 * Run one read_file call against the turn's files. Never throws: a problem is
 * an `{ error }` the model can relay.
 */
export async function executeReadFile(args: unknown, files: ChatFile[] | null | undefined, deps: ReadFileDeps = {}): Promise<ReadFileResult> {
    const a = (args && typeof args === 'object' ? args : {}) as { name?: unknown, query?: unknown, pages?: unknown };
    const found = fileToRead(Array.isArray(files) ? files : [], a.name);
    if ('error' in found) return found as ReadFileResult;
    const file = found as ChatFile;
    const { text, complete } = await textOfFile(file, deps);
    const { pages, numbered } = pagesOf(text);
    if (pages.length === 0) return { error: `The text of "${file.name}" could not be read back.` };
    const unit = numbered ? 'page' : 'part';
    const cap = deps.maxChars ?? READ_MAX_CHARS;
    const query = typeof a.query === 'string' ? a.query.trim() : '';
    const body = query && isBlank(a.pages) ? readQuery(pages, unit, query, cap) : readRange(pages, unit, a.pages, cap);
    if (body.error) return body;
    const notes = [...fileNotes(unit, complete), ...(body.note ? [body.note] : [])];
    return { name: file.name, unit, totalPages: pages.length, ...body, ...(notes.length ? { note: notes.join(' ') } : {}) };
}

/** What one view_image call returns. */
export interface ViewImageResult {
    error?: string;
    files?: string[];
    name?: string;
    shown?: boolean;
    note?: string;
}

/** An image content block for the model. */
export interface ImagePart {
    type: 'image_url';
    image_url: { url: string, detail: 'auto' };
}

export interface ViewImageDeps {
    /** Adds the picture to this turn (the turn's own messages); absent = the chat cannot show one. */
    onViewImage?: ((part: ImagePart, name: string) => void) | null;
    /** A short-lived URL for a storage key (the adapters turn it back into bytes). */
    sign?: (key: string) => string;
}

/** Run one view_image call. Never throws. */
export function executeViewImage(args: unknown, files: ChatFile[] | null | undefined, deps: ViewImageDeps = {}): ViewImageResult {
    const list = Array.isArray(files) ? files : [];
    const a = (args && typeof args === 'object' ? args : {}) as { name?: unknown };
    const name = typeof a.name === 'string' ? a.name : '';
    const file = name ? findFile(list, name) : null;
    if (!file || file.kind !== 'image') {
        return { error: `There is no image called "${name}" in this conversation.`, files: latestFiles(list).filter(isImage).map(f => f.name) };
    }
    if (typeof deps.onViewImage !== 'function') return { error: 'Images cannot be shown again in this chat.' };
    let url = file.inlineImage || null;
    if (file.storageKey) {
        try {
            const sign = deps.sign || ((key: string) => (nodeRequire('../../utils/tempDownloadUrl') as { generateTempDownloadUrl: (k: string, ttl: number) => string }).generateTempDownloadUrl(key, 900));
            url = sign(file.storageKey);
        } catch { url = null; }
    }
    if (!url) return { error: `The image "${file.name}" is no longer available.` };
    deps.onViewImage({ type: 'image_url', image_url: { url, detail: 'auto' } }, file.name);
    return { name: file.name, shown: true, note: 'The image is now attached to the person\'s latest message, for this turn only.' };
}
