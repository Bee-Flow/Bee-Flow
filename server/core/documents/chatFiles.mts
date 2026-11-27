/**
 * The files a chat holds, and the read_attachment tool that reads them back.
 *
 * A file attached to a chat is read once, in the turn it arrives. Later turns
 * replay what was kept of it: the full text while it fits the history budget
 * (core/agentRuntime/historyHydrator.js), otherwise the start and the end. The
 * read_attachment tool is how the model gets at the rest: by name, from a
 * position, or around a phrase.
 *
 * Scope: only the attachments of the conversation the turn belongs to. The
 * list is built per turn from the conversation's own messages; a storage key
 * is honoured only when it came from the stored conversation (a persisted
 * sidecar) or sits under the asking person's own users/<id>/ prefix, the same
 * rule the hydrator signs image URLs by. A key sent in a request body for
 * someone else's file is never read.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { isPersistedSidecar } = nodeRequire('../conversation/historyMerge') as { isPersistedSidecar: (att: unknown) => boolean };

export const READ_ATTACHMENT_TOOL_NAME = 'read_attachment';

/** Characters one call returns when reading by position. */
const READ_CHUNK_CHARS = 24_000;
/** Characters around each hit when reading around a phrase. */
const PASSAGE_RADIUS = 1_200;
const MAX_PASSAGES = 8;
/** Names the tool lists for the model, at most. */
const MAX_LISTED = 50;

export interface ChatFile {
    name: string;
    /** Storage key of the full extracted text, when the reader may use it. */
    extractionKey?: string;
    /** What the conversation kept inline (the whole text, or its start and end). */
    text?: string;
}

interface SidecarLike {
    name?: unknown;
    type?: unknown;
    extractionKey?: unknown;
    extractedText?: unknown;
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

/**
 * The readable files of a conversation, oldest first. `trusted`: the messages
 * are the stored rows themselves (the agent runtime reads its conversation
 * row), so every sidecar counts as persisted.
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

/** One sidecar as a readable file, or null (an image, or nothing kept to read). */
function chatFileOf(att: SidecarLike | null | undefined, userId: string | null | undefined, trusted: boolean): ChatFile | null {
    if (!att || typeof att !== 'object' || typeof att.name !== 'string' || !att.name) return null;
    if (typeof att.type === 'string' && att.type.startsWith('image/')) return null;
    const file: ChatFile = { name: att.name };
    if (mayReadKey(att.extractionKey, userId, trusted || isPersistedSidecar(att))) file.extractionKey = att.extractionKey;
    if (typeof att.extractedText === 'string' && att.extractedText) file.text = att.extractedText;
    return file.extractionKey || file.text ? file : null;
}

/** The tool definition, with the names the model may ask for. */
export function readAttachmentTool(files: ChatFile[]) {
    const names = [...new Set(files.map(f => f.name))].slice(-MAX_LISTED);
    return {
        type: 'function',
        function: {
            name: READ_ATTACHMENT_TOOL_NAME,
            description: 'Read a file that was attached earlier in THIS conversation. Use it when a question needs a part of the file that is not in the conversation above (it shows where something was left out). Read by position with `start`, or pass `query` to get the passages around a word, name, number or reference. Never ask the person to attach the file again before trying this.',
            parameters: {
                type: 'object',
                properties: {
                    name: { type: 'string', enum: names, description: 'The file name, exactly as attached.' },
                    query: { type: 'string', description: 'Optional: a word, name, number or phrase to find in the file. Returns the passages around each place it occurs.' },
                    start: { type: 'integer', minimum: 0, description: 'Optional: the character position to read from (default 0). The result says where the next part starts.' },
                },
                required: ['name'],
            },
        },
    };
}

/** The most recent file with this name (case-insensitive). */
function findFile(files: ChatFile[], name: string): ChatFile | null {
    const wanted = name.trim().toLowerCase();
    for (let i = files.length - 1; i >= 0; i--) {
        if (files[i].name.toLowerCase() === wanted) return files[i];
    }
    return null;
}

/** Passages around every occurrence of `query` (case-insensitive), merged where they overlap. */
function passagesAround(text: string, query: string) {
    const hay = text.toLowerCase();
    const needle = query.toLowerCase();
    const windows: Array<{ start: number, end: number }> = [];
    let total = 0;
    for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
        total++;
        const start = Math.max(0, at - PASSAGE_RADIUS);
        const end = Math.min(text.length, at + needle.length + PASSAGE_RADIUS);
        const last = windows[windows.length - 1];
        if (last && start <= last.end) last.end = Math.max(last.end, end);
        else if (windows.length < MAX_PASSAGES) windows.push({ start, end });
    }
    return { total, passages: windows.map(w => ({ start: w.start, text: text.slice(w.start, w.end) })) };
}

/** What one call returns: an error, or (part of) the text. */
export interface ReadAttachmentResult {
    error?: string;
    files?: string[];
    name?: string;
    totalChars?: number;
    note?: string;
    matches?: number;
    passages?: Array<{ start: number, text: string }>;
    start?: number;
    end?: number;
    text?: string;
    nextStart?: number | null;
}

export interface ReadAttachmentDeps {
    load?: (key: string) => Promise<string | null>;
}

/**
 * The text a file can be read from: the stored full text, else what the
 * conversation kept inline (then `complete` says whether that is all of it).
 */
async function textOfFile(file: ChatFile, deps: ReadAttachmentDeps): Promise<{ text: string, complete: boolean }> {
    if (file.extractionKey) {
        const load = deps.load || nodeRequire('./extractedTextStore').loadExtractedTextCached as (key: string) => Promise<string | null>;
        let full: string | null = null;
        try { full = await load(file.extractionKey); } catch { full = null; }
        if (typeof full === 'string') return { text: full, complete: true };
    }
    const text = file.text || '';
    // Without a stored full text, a tiered sidecar is only the start and the end.
    return { text, complete: !file.extractionKey && !text.includes('[…middle of ') };
}

/** The call's position: a whole number within the text. */
function startOf(raw: unknown, length: number): number {
    const n = Number(raw);
    return Math.min(Math.max(0, Number.isFinite(n) ? Math.floor(n) : 0), length);
}

/**
 * Run one read_attachment call against the turn's files. Never throws: a
 * problem is an `{ error }` the model can relay.
 */
export async function executeReadAttachment(args: unknown, files: ChatFile[] | null | undefined, deps: ReadAttachmentDeps = {}): Promise<ReadAttachmentResult> {
    const list = Array.isArray(files) ? files : [];
    const a = (args && typeof args === 'object' ? args : {}) as { name?: unknown, query?: unknown, start?: unknown };
    if (list.length === 0) return { error: 'No files were attached earlier in this conversation.' };
    const name = typeof a.name === 'string' ? a.name : '';
    const file = name ? findFile(list, name) : null;
    if (!file) {
        return { error: `There is no file called "${name}" in this conversation.`, files: [...new Set(list.map(f => f.name))] };
    }
    const { text, complete } = await textOfFile(file, deps);
    if (!text) return { error: `The text of "${file.name}" could not be read back.` };

    const base = { name: file.name, totalChars: text.length, ...(complete ? {} : { note: 'Only the start and the end of this file were kept; the middle is not available.' }) };
    const query = typeof a.query === 'string' ? a.query.trim() : '';
    if (query) {
        const { total, passages } = passagesAround(text, query);
        if (total === 0) return { ...base, matches: 0, note: `"${query}" does not occur in this file. Read it by position with start instead.` };
        return { ...base, matches: total, passages };
    }
    const start = startOf(a.start, text.length);
    const end = Math.min(text.length, start + READ_CHUNK_CHARS);
    return { ...base, start, end, text: text.slice(start, end), nextStart: end < text.length ? end : null };
}
