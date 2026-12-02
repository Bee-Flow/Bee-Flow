/**
 * Checkable facts about a PDF made in the chat (./documentPdfDelivery.mts), for the model to report
 * from in this turn and in later ones (the files list keeps them, core/documents/chatFilesPrompt.mts):
 *
 *   checkLine(result, source)    "check: 103 of 103 facts match Offerte.pdf; 4 sentences worded differently"
 *   pageHeadings(pages)          per page the headings on it, read from the PDF's own text: lines set
 *                                clearly larger than the page body's text
 *   factsLine(check, headings)   both in one line for the files list
 */
import type { FactsCheckResult } from '../core/documents/factsCheck.mts';
import type { PdfPage } from '../core/documents/pdfPage.mts';

/** A line counts as a heading when its text is at least this much larger than the body text. */
const HEADING_SCALE = 1.15;
const HEADING_MAX_CHARS = 90;
const HEADINGS_PER_PAGE = 6;
const FACTS_LINE_CHARS = 400;

export function checkLine(result: FactsCheckResult, source: string): string {
    if (result.sourceEmpty) return `check: ${source} has no readable text, so nothing was checked`;
    const parts = [`check: ${result.kept} of ${result.facts} facts match ${source}`];
    const reworded = result.sentences - result.sentencesKept;
    if (reworded > 0) parts.push(`${reworded} sentence${reworded === 1 ? '' : 's'} worded differently`);
    if (result.missing.length) parts.push(`${result.missing.length} missing`);
    if (result.changed.length) parts.push(`${result.changed.length} changed`);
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

/** Per page (index 0 = page 1) the headings on it, top to bottom. */
export function pageHeadings(pages: readonly PdfPage[]): string[][] {
    const body = bodySize(pages);
    if (!body) return pages.map(() => []);
    return pages.map((page) => page.lines
        .filter((line) => line.size >= body * HEADING_SCALE && line.text.length >= 2 && line.text.length <= HEADING_MAX_CHARS)
        .map((line) => line.text.trim())
        .slice(0, HEADINGS_PER_PAGE));
}

/** "1: Offerte · Werkzaamheden" per page that has headings. */
export function headingLines(headings: readonly string[][]): string[] {
    return headings.flatMap((list, i) => (list.length ? [`${i + 1}: ${list.join(' · ')}`] : []));
}

/** The facts of a made PDF as one line for the files list of later turns. */
export function factsLine(check: string | null, headings: readonly string[][]): string {
    const pages = headingLines(headings);
    const line = [check, pages.length ? `headings per page: ${pages.join('; ')}` : ''].filter(Boolean).join('. ');
    return line.length > FACTS_LINE_CHARS ? `${line.slice(0, FACTS_LINE_CHARS - 1)}…` : line;
}
