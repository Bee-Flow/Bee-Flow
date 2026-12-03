/**
 * Layout facts read from the finished PDF's own text (core/documents/pdfPage.mts lines: text, x, endX, baseline y and
 * size, in PDF points), for what the measurement inside the page cannot see (./layoutMeasure.mts measures the
 * document, not Chromium's header template):
 *
 *   bandOverlaps(pages, headerText)   a line of the page header (its text is part of the lifted header's text) that
 *                                     crosses a line of the page's own text: the header is taller in print than the
 *                                     room the page gives it, and runs into the first heading
 *   wrappedAddresses(pages)           an e-mail address cut over two lines ("info@voltaris-" / "installatie.example")
 *
 * Both answer short English warnings with the fix, as ./layoutLint.mts does. Pure; plain string scanning.
 */
import type { PdfPage, PdfLine } from '../pdfPage.mts';

/** Two lines cross when their boxes share this many points across and this share of the smaller size up and down. */
const MIN_ACROSS_PT = 2;
const MIN_DOWN_SHARE = 0.25;
/** A header line stands in the top part of the page. */
const HEADER_ZONE = 0.4;
/** How far a line's letters reach above and below its baseline, as shares of its size. */
const ASCENT = 0.78;
const DESCENT = 0.22;
const MAX_WARNINGS = 2;

const fold = (text: string): string => [...text.toLowerCase()].map((ch) => (ch.trim() === '' ? ' ' : ch)).join('').split(' ').filter(Boolean).join(' ');
const clip = (text: string, n = 40): string => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/** Whether two lines' boxes cross. */
export function linesCross(a: PdfLine, b: PdfLine): boolean {
    const across = Math.min(a.endX, b.endX) - Math.max(a.x, b.x);
    const down = Math.min(a.y + a.size * ASCENT, b.y + b.size * ASCENT) - Math.max(a.y - a.size * DESCENT, b.y - b.size * DESCENT);
    return across > MIN_ACROSS_PT && down > Math.min(a.size, b.size) * MIN_DOWN_SHARE;
}

export function bandOverlaps(pages: readonly PdfPage[], headerText: string | null | undefined): string[] {
    const header = fold(headerText ?? '');
    if (!header) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    pages.forEach((page, i) => {
        const top = page.height * (1 - HEADER_ZONE);
        const inHeader = (l: PdfLine) => l.y >= top - l.size && fold(l.text).length >= 2 && header.includes(fold(l.text));
        const band = page.lines.filter(inHeader);
        const own = page.lines.filter((l) => !inHeader(l));
        for (const h of band) {
            const hit = own.find((l) => linesCross(h, l));
            if (!hit) continue;
            const key = `${fold(h.text)}|${fold(hit.text)}`;
            const pagesSeen = seen.has(key);
            seen.add(key);
            if (!pagesSeen) out.push(`Page header runs into the text on page ${i + 1}: '${clip(h.text)}' overlaps '${clip(hit.text)}'. The header is taller in print than its room: put it on fewer lines (shorter text, white-space: nowrap, smaller type) or give the top margin more room.`);
        }
    });
    return out.slice(0, MAX_WARNINGS);
}

/** The e-mail address a line ends with when it is cut off there ("info@voltaris-"), or null. */
function cutAddress(line: PdfLine): string | null {
    const last = line.text.trim().split(' ').pop() ?? '';
    const at = last.indexOf('@');
    if (at <= 0) return null;
    const domain = last.slice(at + 1);
    return !domain || !domain.includes('.') || domain.endsWith('-') || domain.endsWith('.') ? last : null;
}

export function wrappedAddresses(pages: readonly PdfPage[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    pages.forEach((page, i) => {
        page.lines.forEach((line, n) => {
            const cut = cutAddress(line);
            const next = page.lines[n + 1];
            if (!cut || !next || seen.has(cut)) return;
            seen.add(cut);
            const rest = next.text.trim().split(' ')[0] ?? '';
            out.push(`E-mail address cut over two lines on page ${i + 1}: '${cut}' / '${clip(rest)}'. Keep it on one line: white-space: nowrap on it, or give its column more room.`);
        });
    });
    return out.slice(0, MAX_WARNINGS);
}
