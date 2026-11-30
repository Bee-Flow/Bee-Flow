/**
 * Page numbers in the text a chat keeps of a file.
 *
 * Writing side (`markPages`): a PDF read page by page gets a `[Page N]` line in
 * front of every page, so the model can say where something is and the
 * read_file tool (chatFiles.mts) can hand back a page range later. The marks go
 * into the page texts AND the flat text the same way, so the Privacy Shield's
 * per-page offsets (pageOffsets.js) still line up: the flat text stays the
 * non-empty pages joined by the separator.
 *
 * Reading side (`pagesOf`): the stored text cut back into its pages. A text
 * without marks (a Word file, a spreadsheet, an OCR result without page
 * breaks) is cut into blocks of about BLOCK_CHARS at paragraph ends, numbered
 * like pages, and says so (`numbered: false`).
 *
 * String operations only: the text comes from a person's upload.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { FLAT_PAGE_SEPARATOR } = nodeRequire('./pageOffsets') as { FLAT_PAGE_SEPARATOR: string };

/** The start of a page mark line. Mistral OCR writes the same form (ocr.js). */
export const PAGE_MARK_OPEN = '[Page ';

/** Size of one block of a text without page marks. */
export const BLOCK_CHARS = 3_000;

interface PageLike {
    pageNumber?: number;
    text?: string;
}

interface ExtractionLike {
    kind?: string;
    text?: string;
    pages?: PageLike[];
}

/**
 * The extraction with a page mark in front of every non-empty page, when it was
 * read page by page; any other extraction unchanged.
 */
export function markPages<T extends ExtractionLike>(result: T): T {
    if (!result || result.kind !== 'text' || !Array.isArray(result.pages) || result.pages.length === 0) return result;
    const pages = result.pages.map((p, i) => {
        const text = typeof p?.text === 'string' ? p.text : '';
        const n = Number.isInteger(p?.pageNumber) ? p.pageNumber as number : i + 1;
        return { ...p, pageNumber: n, text: text ? `${PAGE_MARK_OPEN}${n}]\n${text}` : '' };
    });
    const text = pages.map(p => p.text).filter(Boolean).join(FLAT_PAGE_SEPARATOR);
    if (!text) return result;
    return { ...result, pages, text };
}

export interface FilePage {
    page: number;
    text: string;
}

export interface FilePages {
    pages: FilePage[];
    /** True when the numbers are the file's own pages, false for blocks. */
    numbered: boolean;
}

/** The page number of a mark line (`[Page 12]`), or null. */
function markNumber(line: string): number | null {
    const trimmed = line.trim();
    if (!trimmed.startsWith(PAGE_MARK_OPEN) || !trimmed.endsWith(']')) return null;
    const digits = trimmed.slice(PAGE_MARK_OPEN.length, -1);
    if (!digits || digits.length > 6) return null;
    for (const ch of digits) if (ch < '0' || ch > '9') return null;
    const n = Number(digits);
    return n > 0 ? n : null;
}

/** The text of a sidecar without the chat's own wrapper (`[name …]` and the `---` lines). */
export function bodyOf(text: string): string {
    let body = text;
    const nl = body.indexOf('\n');
    const first = nl === -1 ? '' : body.slice(0, nl).trim();
    if (first.startsWith('[') && first.endsWith(']') && markNumber(first) === null && body.startsWith('---\n', nl + 1)) {
        body = body.slice(nl + 5);
        if (body.endsWith('\n---')) body = body.slice(0, -4);
    }
    return body.trim();
}

/** Pages from the page marks, or null when the text has none. */
function markedPages(text: string): FilePage[] | null {
    const pages: FilePage[] = [];
    let current: FilePage | null = null;
    let lead = '';
    for (const line of text.split('\n')) {
        const n = markNumber(line);
        if (n !== null) {
            if (current) current.text = current.text.trim();
            current = { page: n, text: '' };
            pages.push(current);
            continue;
        }
        if (current) current.text += `${line}\n`;
        else lead += `${line}\n`;
    }
    if (pages.length === 0) return null;
    const last = pages[pages.length - 1];
    last.text = last.text.trim();
    // Text before the first mark (a drawing legend, a heading) belongs to the first page.
    if (lead.trim()) pages[0].text = `${lead.trim()}\n\n${pages[0].text}`.trim();
    return pages;
}

/** Blocks of about BLOCK_CHARS, cut at a paragraph or line end where there is one nearby. */
function blocksOf(text: string): FilePage[] {
    const blocks: FilePage[] = [];
    let at = 0;
    while (at < text.length) {
        let end = Math.min(text.length, at + BLOCK_CHARS);
        if (end < text.length) {
            const window = text.slice(at + Math.floor(BLOCK_CHARS / 2), end);
            const para = window.lastIndexOf('\n\n');
            const line = window.lastIndexOf('\n');
            const cut = para !== -1 ? para : line;
            if (cut !== -1) end = at + Math.floor(BLOCK_CHARS / 2) + cut;
        }
        const piece = text.slice(at, end).trim();
        if (piece) blocks.push({ page: blocks.length + 1, text: piece });
        at = end;
    }
    return blocks;
}

/** The stored text of a file as pages (its own, or blocks). */
export function pagesOf(text: string): FilePages {
    const body = bodyOf(typeof text === 'string' ? text : '');
    if (!body) return { pages: [], numbered: false };
    const marked = markedPages(body);
    if (marked) return { pages: marked, numbered: true };
    return { pages: blocksOf(body), numbered: false };
}

/** How many page marks a text holds (the pages a complete inline text shows). */
export function countPageMarks(text: string): number {
    let count = 0;
    for (const line of (typeof text === 'string' ? text : '').split('\n')) if (markNumber(line) !== null) count++;
    return count;
}

export interface PageRange {
    from: number;
    to: number;
}

/** Whole digits only, as a number; null for anything else. */
function wholeNumber(raw: string): number | null {
    const s = raw.trim();
    if (!s || s.length > 6) return null;
    for (const ch of s) if (ch < '0' || ch > '9') return null;
    const n = Number(s);
    return n > 0 ? n : null;
}

/** "pages 3", "page 3", "p. 3", "p3" → "3". */
function withoutPageWord(s: string): string {
    for (const word of ['pages', 'page', 'p.', 'p']) {
        if (s.startsWith(word)) return s.slice(word.length).trim();
    }
    return s;
}

/**
 * A page range the model asked for: "3", "3-5", "3–5" (en dash), "3 to 5",
 * "5-" (from 5 on). Null when it is not one.
 */
export function parsePageRange(raw: unknown): PageRange | null {
    if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return { from: raw, to: raw };
    if (typeof raw !== 'string') return null;
    const s = raw.trim().toLowerCase().replace('–', '-').replace('—', '-').replace(' to ', '-');
    const dash = s.indexOf('-');
    if (dash === -1) {
        const n = wholeNumber(withoutPageWord(s));
        return n === null ? null : { from: n, to: n };
    }
    const from = wholeNumber(withoutPageWord(s.slice(0, dash)));
    if (from === null) return null;
    const rest = s.slice(dash + 1);
    if (!rest.trim()) return { from, to: Number.MAX_SAFE_INTEGER };
    const to = wholeNumber(rest);
    if (to === null) return null;
    return from <= to ? { from, to } : { from: to, to: from };
}
