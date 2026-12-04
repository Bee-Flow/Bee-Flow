/**
 * read_file: one call against the earlier files of this conversation
 * (./chatFiles.mts collects them and holds the tool definitions). A page
 * range, the pages that best match a query (./passageRanking.mts), or the
 * start; capped per call by CHAT_FILE_READ_MAX_CHARS (0 = no limit), with
 * where to continue. Never throws: a problem is an `{ error }` the model can
 * relay.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import { pagesOf, parsePageRange, BLOCK_CHARS, type FilePage } from './pageMarks.mts';
import { rankPages } from './passageRanking.mts';
import { findFile, latestFiles, MIDDLE_LEFT_OUT, VIEW_IMAGE_TOOL_NAME, type ChatFile } from './chatFiles.mts';
import { isLibraryFileKey, newestLibraryVersion, readLibraryText } from './libraryFileSource.mts';

const nodeRequire = createRequire(import.meta.url);

/** Characters one read_file call returns at most. 0 = no limit. */
const READ_MAX_CHARS = envInt('CHAT_FILE_READ_MAX_CHARS', 40_000, { min: 0 });
/** Pages a query answer holds at most. */
const MAX_QUERY_PAGES = 4;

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
    /** Who reads: a file from Documents opens through its document's read rule for this person. */
    userId?: string | null;
    /** The text of a Documents file version (./libraryFileSource.mts readLibraryText by default). */
    readLibrary?: (key: string, userId: string) => Promise<{ text: string } | { error: string }>;
    /** The per-call cap in characters (0 = none); the env setting by default. */
    maxChars?: number;
}

/**
 * The text a file can be read from: a Documents file's own version, else the
 * stored full text, else what the conversation kept inline (then `complete`
 * says whether that is all of it).
 */
async function textOfFile(file: ChatFile, deps: ReadFileDeps): Promise<{ text: string, complete: boolean } | { error: string }> {
    if (isLibraryFileKey(file.storageKey)) {
        if (!deps.userId) return { error: 'Sign in to read this file.' };
        const read = await (deps.readLibrary ?? readLibraryText)(file.storageKey, deps.userId);
        return 'error' in read ? read : { text: read.text, complete: true };
    }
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
    const named = name ? findFile(list, name) : null;
    // A Documents file is one file: its old name finds its newest version too.
    const file = named ? newestLibraryVersion(list, named) : null;
    if (!file) return { error: `There is no file called "${name}" in this conversation.`, files: latestFiles(list).map(f => f.name) };
    if (file.kind === 'image') return { error: `"${file.name}" is an image: call ${VIEW_IMAGE_TOOL_NAME} to look at it.` };
    if (file.state === 'unavailable') return { error: `The content of "${file.name}" could not be kept, so it cannot be read again. Say so to the person.` };
    return file;
}

/** The pages a call asks for: those that best match its query, else its page range (or the start). */
function readBody(pages: FilePage[], unit: 'page' | 'part', a: { query?: unknown, pages?: unknown }, cap: number): ReadFileResult {
    const query = typeof a.query === 'string' ? a.query.trim() : '';
    return query && isBlank(a.pages) ? readQuery(pages, unit, query, cap) : readRange(pages, unit, a.pages, cap);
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
    const source = await textOfFile(file, deps);
    if ('error' in source) return { error: source.error };
    const { text, complete } = source;
    const { pages, numbered } = pagesOf(text);
    if (pages.length === 0) return { error: `The text of "${file.name}" could not be read back.` };
    const unit = numbered ? 'page' : 'part';
    const body = readBody(pages, unit, a, deps.maxChars ?? READ_MAX_CHARS);
    if (body.error) return body;
    const notes = [...fileNotes(unit, complete), ...(body.note ? [body.note] : [])];
    return { name: file.name, unit, totalPages: pages.length, ...body, ...(notes.length ? { note: notes.join(' ') } : {}) };
}
