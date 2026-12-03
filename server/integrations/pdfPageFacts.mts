/**
 * Checkable facts about a PDF made in the chat (./documentPdfDelivery.mts), for the model to report
 * from in this turn and in later ones (the files list keeps them, core/documents/chatFilesPrompt.mts):
 *
 *   checkLine(result, source)        "check: 103 of 103 facts match Offerte.pdf; 2 missing"
 *   pageHeadings(pages)              per page the headings on it, read from the PDF's own text: lines set
 *                                    clearly larger than the page body's text
 *   repeatedHeader(sourcePages)      the lines the source repeats at the top of every page (its header)
 *   headerOnPages(pages, lines)      per page whether the made PDF shows that header near its top
 *   doubledPages(pages)              the pages that show a block of page 1 (its letterhead) twice
 *   pageLines(pages, headings, hdr)  per page one line: "2: header no; headings: Totalen · Planning", or
 *                                    the words a page starts with when it has no heading, so "the totals are
 *                                    under the table" cannot be said when they open page 2
 *   headerFact(sourceRepeats, hdr)   "the source repeats its header on every page; this document shows it on
 *                                    page 1 only", or null
 *   factsLine(check, pages, fact)    all of it in one line for the files list
 */
import type { FactsCheckResult } from '../core/documents/factsCheck.mts';
import type { PdfPage } from '../core/documents/pdfPage.mts';

/** A line counts as a heading when its text is at least this much larger than the body text. */
const HEADING_SCALE = 1.15;
/** A short line without a full stop at the end counts with less: the body size plus this share. */
const SHORT_HEADING_SCALE = 1.08;
const SHORT_HEADING_CHARS = 48;
const HEADING_MAX_CHARS = 90;
const HEADINGS_PER_PAGE = 6;
const FACTS_LINE_CHARS = 400;
const START_CHARS = 48;
/** Lines from the top of a page a header is looked for in. */
const HEADER_LINES = 6;

export function checkLine(result: FactsCheckResult, source: string): string {
    if (result.sourceEmpty) return `check: ${source} has no readable text, so nothing was checked`;
    const parts = [`check: ${result.kept} of ${result.facts} facts match ${source}`];
    if (result.missing.length) parts.push(`${result.missing.length} missing`);
    if (result.changed.length) parts.push(`${result.changed.length} changed`);
    if (result.changedLabels?.length) parts.push(`${result.changedLabels.length} label${result.changedLabels.length === 1 ? '' : 's'} renamed`);
    if (result.added?.length) parts.push(`${result.added.length} text${result.added.length === 1 ? '' : 's'} added`);
    const reworded = result.sentences - result.sentencesKept - result.missing.filter((m) => m.kind === 'sentence').length;
    if (reworded > 0) parts.push(`${reworded} sentence${reworded === 1 ? '' : 's'} worded differently`);
    return parts.join('; ');
}

/** The size most of a page's characters are set in. */
function bodySize(pages: readonly PdfPage[]): number {
    const chars = new Map<number, number>();
    for (const page of pages) {
        for (const line of page.lines) {
            const size = Math.round(line.size * 2) / 2;
            chars.set(size, (chars.get(size) ?? 0) + line.text.length);
        }
    }
    let best = 0;
    let most = -1;
    for (const [size, count] of chars) if (count > most) [best, most] = [size, count];
    return best;
}

function isHeading(text: string, size: number, body: number): boolean {
    if (text.length < 2 || text.length > HEADING_MAX_CHARS) return false;
    if (size >= body * HEADING_SCALE) return true;
    return size >= body * SHORT_HEADING_SCALE && text.length <= SHORT_HEADING_CHARS && !text.endsWith('.') && !text.endsWith(',');
}

/** Per page (index 0 = page 1) the headings on it, top to bottom. */
export function pageHeadings(pages: readonly PdfPage[]): string[][] {
    const body = bodySize(pages);
    if (!body) return pages.map(() => []);
    return pages.map((page) => page.lines
        .filter((line) => isHeading(line.text.trim(), line.size, body))
        .map((line) => line.text.trim())
        .slice(0, HEADINGS_PER_PAGE));
}

const fold = (text: string): string => [...text.toLowerCase()].map((c) => (c.trim() === '' ? ' ' : c)).join('').split(' ').filter(Boolean).join(' ');

/** The lines at the top of page 1 that come back at the top of every other page (at least two pages). */
export function repeatedHeader(sourcePages: readonly (readonly string[])[]): string[] {
    if (sourcePages.length < 2) return [];
    const tops = sourcePages.map((lines) => new Set(lines.slice(0, HEADER_LINES).map(fold).filter((l) => l.length >= 3)));
    const first = [...(tops[0] ?? [])];
    return first.filter((line) => tops.every((top) => top.has(line)));
}

/**
 * Per page whether one of the header lines stands near its top (null when there is no header to look for). A page
 * header the browser draws in the top margin comes after the page's own text in the PDF, so the last lines count too.
 */
export function headerOnPages(pageTexts: readonly (readonly string[])[], header: readonly string[]): Array<boolean | null> {
    if (!header.length) return pageTexts.map(() => null);
    const wanted = new Set(header);
    return pageTexts.map((lines) => [...lines.slice(0, HEADER_LINES), ...lines.slice(-HEADER_LINES)].some((l) => wanted.has(fold(l))));
}

/** The fact about a source that repeats its header on every page, when the made PDF does not; null otherwise. */
export function headerFact(sourceRepeats: boolean, header: ReadonlyArray<boolean | null>): string | null {
    if (!sourceRepeats || header.length < 2) return null;
    const missing = header.map((h, i) => (h === false ? i + 1 : 0)).filter((n) => n > 0);
    if (!missing.length) return null;
    const shown = header.map((h, i) => (h === true ? i + 1 : 0)).filter((n) => n > 0);
    const where = shown.length ? `page${shown.length === 1 ? '' : 's'} ${shown.join(', ')} only` : 'no page';
    return `the source repeats its header on every page; this document shows it on ${where} (missing on page${missing.length === 1 ? '' : 's'} ${missing.join(', ')})`;
}

const clip = (text: string, n: number): string => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/** A line of page 1 that names a block (a letterhead line, an address): long enough, with a letter in it. */
const BLOCK_LINE_CHARS = 12;
const hasLetter = (text: string): boolean => text.toLowerCase() !== text.toUpperCase();

/**
 * The pages (1-based) that show a block of page 1 twice: at least two of its lines each stand there more than once
 * (a letterhead pasted into the text under the page header that already repeats it).
 */
export function doubledPages(pageTexts: readonly (readonly string[])[]): number[] {
    const block = new Set((pageTexts[0] ?? []).map(fold).filter((l) => l.length >= BLOCK_LINE_CHARS && hasLetter(l)));
    if (block.size < 2) return [];
    return pageTexts.flatMap((lines, i) => {
        const seen = new Map<string, number>();
        for (const l of lines.map(fold)) if (block.has(l)) seen.set(l, (seen.get(l) ?? 0) + 1);
        return [...seen.values()].filter((n) => n > 1).length >= 2 ? [i + 1] : [];
    });
}

/** Per page one line: whether it has the header (and a block of page 1 twice), its headings, else the words it starts with. */
export function pageLines(pageTexts: readonly (readonly string[])[], headings: readonly string[][], header: ReadonlyArray<boolean | null> = [], twice: readonly number[] = []): string[] {
    const count = Math.max(pageTexts.length, headings.length);
    const out: string[] = [];
    for (let i = 0; i < count; i += 1) {
        const parts: string[] = [];
        const h = header[i];
        if (h === true || h === false) parts.push(`header ${h ? 'yes' : 'no'}`);
        if (twice.includes(i + 1)) parts.push('the letterhead block twice');
        const list = headings[i] ?? [];
        if (list.length) parts.push(`headings: ${list.join(' · ')}`);
        else {
            const start = (pageTexts[i] ?? []).map((l) => l.trim()).find((l) => l.length > 0);
            if (start) parts.push(`no heading, starts "${clip(start, START_CHARS)}"`);
        }
        if (parts.length) out.push(`${i + 1}: ${parts.join('; ')}`);
    }
    return out;
}

/** "1: Offerte · Werkzaamheden" per page that has headings. */
export function headingLines(headings: readonly string[][]): string[] {
    return headings.flatMap((list, i) => (list.length ? [`${i + 1}: ${list.join(' · ')}`] : []));
}

/** The facts of a made PDF as one line for the files list of later turns. */
export function factsLine(check: string | null, pages: readonly string[], fact: string | null = null): string {
    const line = [check, fact, pages.length ? `pages: ${pages.join('; ')}` : ''].filter(Boolean).join('. ');
    return line.length > FACTS_LINE_CHARS ? `${line.slice(0, FACTS_LINE_CHARS - 1)}…` : line;
}
