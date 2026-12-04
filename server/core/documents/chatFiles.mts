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
 * This module collects the files and defines the tools; read_file runs in
 * ./chatFileRead.mts, view_image here.
 *
 * Scope: only the attachments of the conversation the turn belongs to. The
 * list is built per turn from the conversation's own messages; a storage key
 * is honoured only when it came from the stored conversation (a persisted
 * sidecar) or sits under the asking person's own users/<id>/ prefix, the same
 * rule the hydrator signs image URLs by. A key sent in a request body for
 * someone else's file is never read. A file of the Documents library is named
 * by its own key and read through its document's read rule
 * (./libraryFileSource.mts), so a card of it only opens for a reader of it.
 */

import { createRequire } from 'node:module';
import { bodyOf, countPageMarks } from './pageMarks.mts';
import { versionFacts, type OfficeOfLike } from './chatFileVersionFacts.mts';
import type { PdfQuality } from './pdfQuality.mts';
import { isFileKeyOf, isLibraryFileKey } from './libraryFileSource.mts';
import { officeOfCard, type CardLike } from './chatFileCards.mts';

const nodeRequire = createRequire(import.meta.url);
const { isPersistedSidecar } = nodeRequire('../conversation/historyMerge') as { isPersistedSidecar: (att: unknown) => boolean };

export const READ_FILE_TOOL_NAME = 'read_file';
export const VIEW_IMAGE_TOOL_NAME = 'view_image';
/** The earlier name of read_file: still recognised in stored agent histories. */
export const LEGACY_READ_TOOL_NAME = 'read_attachment';
export const CHAT_FILE_TOOL_NAMES: ReadonlySet<string> = new Set([READ_FILE_TOOL_NAME, VIEW_IMAGE_TOOL_NAME, LEGACY_READ_TOOL_NAME]);

/** Names the tools list for the model, at most. */
const MAX_LISTED = 50;
/** The marker the tiered store leaves where the middle of a long text was cut out (extractedTextStore.js). */
export const MIDDLE_LEFT_OUT = '[…middle of ';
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
    /** An Office file, PDF or picture whose original bytes are kept: the format it was read as ("docx", "pdf"). */
    format?: string;
    /** sha256 of the bytes behind `storageKey`. */
    packageHash?: string;
    /** 1 is the upload itself; a higher number is a changed copy made in this chat (office_edit). */
    version?: number;
    /** The file and version a changed copy was made from. */
    derivedFrom?: { name: string; version: number };
    /** The name of the file a copy saved under another name continues (its version 1 is that file's upload). */
    line?: string;
    /** One line about the edit that made this version ("format_text s2/2…s8/2 (7)"). */
    lastChange?: string;
    /** A PDF made from a document of the chat: which document, at which state of its content (and its revision id). */
    built?: { documentId: string; fingerprint: string; versionId?: string };
    /** Checkable facts about a made PDF (its check against the original, the headings per page). */
    facts?: string;
    /** A made PDF's numbers (pages, cut-off and crossing content, header, lost facts), to compare a remake with. */
    quality?: PdfQuality;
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
    format?: unknown;
    packageHash?: unknown;
    read?: { state?: unknown, pages?: unknown } | null;
}

interface MessageLike {
    attachments?: unknown;
    /** The cards of the files a tool made in that turn; a changed copy of a person's file carries `officeOf`. */
    files?: unknown;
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

/** Whether a storage key sits under this person's own users/<id>/ prefix (the only keys a file of theirs is read or changed from). */
export function isOwnKey(key: unknown, userId: string | null | undefined): key is string {
    return typeof key === 'string' && !!userId && key.startsWith(`users/${userId}/`);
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
    if (isFileKeyOf(att.storageKey, userId)) {
        file.storageKey = att.storageKey;
        if (typeof att.format === 'string' && att.format) file.format = att.format;
        if (typeof att.packageHash === 'string' && att.packageHash) file.packageHash = att.packageHash;
    }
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
        addCardVersions(msg, files, userId);
    }
    return files;
}

/** The versions the cards of one message stored, added to `files`. */
function addCardVersions(msg: MessageLike | null | undefined, files: ChatFile[], userId: string | null | undefined): void {
    const cards = msg && Array.isArray(msg.files) ? msg.files as CardLike[] : [];
    for (const card of cards) {
        // A card that only showed a file beside the chat (show_file) is not a new version of it.
        const version = card && typeof card === 'object' && card.source !== 'show_file' ? versionFileOf(officeOfCard(card), files, userId) : null;
        if (version) files.push(version);
    }
}

const PICTURE_FORMATS: ReadonlySet<string> = new Set(['png', 'jpeg', 'jpg', 'webp', 'gif']);

/**
 * A version of a Documents library file in the chat: readable from its own bytes (read_file reads the text of this
 * version, ./libraryFileSource.mts readLibraryText; a picture is looked at), never the text of an earlier upload
 * that happens to carry the same name.
 */
function libraryFileOf(officeOf: OfficeOfLike & { name: string }): ChatFile {
    const picture = typeof officeOf.format === 'string' && PICTURE_FORMATS.has(officeOf.format.toLowerCase());
    return { name: officeOf.name, kind: picture ? 'image' : kindOf(null, officeOf.name), state: 'readable' };
}

/**
 * A changed copy of a person's file (the card office_edit leaves), as a file of the conversation under the
 * same name, so a name finds its latest version. It keeps the text the upload was read as (read_file reads
 * that); its bytes are the copy's own. Only a copy under the asking person's own prefix counts, or a version of a
 * Documents library file (read through its document's read rule).
 */
export function versionFileOf(officeOf: OfficeOfLike | null | undefined, earlier: ChatFile[], userId: string | null | undefined): ChatFile | null {
    if (!officeOf || typeof officeOf !== 'object' || typeof officeOf.name !== 'string' || !officeOf.name) return null;
    if (!isFileKeyOf(officeOf.storageKey, userId) || typeof officeOf.version !== 'number' || officeOf.version < 1) return null;
    const before = findFile(earlier, officeOf.name);
    const fresh: ChatFile = { name: officeOf.name, kind: kindOf(null, officeOf.name), state: 'unavailable' };
    const base: ChatFile = isLibraryFileKey(officeOf.storageKey) ? libraryFileOf({ ...officeOf, name: officeOf.name }) : before ? { ...before } : fresh;
    const file: ChatFile = { ...base, name: officeOf.name, storageKey: officeOf.storageKey, version: officeOf.version };
    delete file.derivedFrom;
    delete file.lastChange;
    delete file.line;
    delete file.built;
    delete file.facts;
    delete file.quality;
    return Object.assign(file, versionFacts(officeOf));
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

export const isImage = (f: ChatFile) => f.kind === 'image';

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
            description: 'Inspect an existing image when its visual content matters, for example to decide what to keep before cropping. Use an attached filename or an image asset reference from this chat. The image is added to this turn for visual inspection.',
            parameters: {
                type: 'object',
                properties: { name: { type: 'string', description: 'The attached filename or asset reference (asset:img_…).' } },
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
export function findFile(files: ChatFile[], name: string): ChatFile | null {
    const wanted = name.trim().toLowerCase();
    for (let i = files.length - 1; i >= 0; i--) {
        if (files[i].name.toLowerCase() === wanted) return files[i];
    }
    return null;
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
