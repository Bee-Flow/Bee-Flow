/**
 * What a PDF made in the chat shows, as a few numbers kept with its card, so a remake can be compared with the
 * version the person already has (integrations/documentPdfDelivery.mts):
 *
 *   pages      pages of the PDF
 *   measured   the layout was measured (cut and overlaps mean something)
 *   cut        content cut off: wider than the page, left of it, or hidden by its box
 *   overlaps   lines of text that cross, in the page and between the page header and the text
 *   header     the repeating page header: on all pages, some, none; null when the document has none
 *   lost       facts and lines of the original missing or changed (null without an original)
 *   pictures   pictures in the PDF (the header's logo included)
 *   doubled    pages that show a block of page 1 (the letterhead) twice
 *
 *   regressionOf(before, now)   the differences as short facts, and `worse`: more cut-off or crossing content, a
 *                               header that was on every page and is not any more, more pages that show the
 *                               letterhead twice, or more of the original lost.
 *                               Fewer pages or a picture gone are told, not counted as worse (a person may ask for it).
 */

export type HeaderShown = 'all' | 'some' | 'none';

export interface PdfQuality {
    pages: number;
    measured: boolean;
    cut: number;
    overlaps: number;
    header: HeaderShown | null;
    lost: number | null;
    pictures: number;
    doubled: number;
}

export interface Regression { worse: boolean; facts: string[] }

/** Per page whether the header shows (null where it is not expected) as one word. */
export function headerShown(presence: ReadonlyArray<boolean | null>): HeaderShown | null {
    const known = presence.filter((p): p is boolean => p !== null);
    if (!known.length) return null;
    if (known.every(Boolean)) return 'all';
    return known.some(Boolean) ? 'some' : 'none';
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
const HEADERS = new Set<unknown>(['all', 'some', 'none']);

/** The numbers of a stored card, read defensively (they come from a stored message); null when there are none. */
export function qualityFrom(value: unknown): PdfQuality | null {
    if (!value || typeof value !== 'object') return null;
    const q = value as Record<string, unknown>;
    if (typeof q.pages !== 'number') return null;
    return {
        pages: count(q.pages), measured: q.measured === true, cut: count(q.cut), overlaps: count(q.overlaps),
        header: HEADERS.has(q.header) ? q.header as HeaderShown : null,
        lost: typeof q.lost === 'number' ? count(q.lost) : null, pictures: count(q.pictures), doubled: count(q.doubled),
    };
}

const HEADER_WORDS: Record<HeaderShown, string> = { all: 'on every page', some: 'on some pages', none: 'on no page' };

/** Cut-off and crossing content, compared only when both layouts were measured. */
function layoutRegression(before: PdfQuality, now: PdfQuality): Regression {
    if (!before.measured || !now.measured) return { worse: false, facts: [] };
    const facts: string[] = [];
    if (now.cut !== before.cut) facts.push(`cut-off content ${before.cut} → ${now.cut}`);
    if (now.overlaps !== before.overlaps) facts.push(`overlapping text ${before.overlaps} → ${now.overlaps}`);
    return { worse: now.cut + now.overlaps > before.cut + before.overlaps, facts };
}

/** The page header and the facts of the original. */
function contentRegression(before: PdfQuality, now: PdfQuality): Regression {
    const facts: string[] = [];
    let worse = false;
    if (before.header === 'all' && now.header !== null && now.header !== 'all') {
        facts.push(`page header ${HEADER_WORDS.all} → ${HEADER_WORDS[now.header]}`);
        worse = true;
    }
    if (now.doubled !== before.doubled) {
        facts.push(`pages that show the letterhead twice ${before.doubled} → ${now.doubled}`);
        worse = worse || now.doubled > before.doubled;
    }
    if (before.lost !== null && now.lost !== null && now.lost !== before.lost) {
        facts.push(`facts of the original missing or changed ${before.lost} → ${now.lost}`);
        worse = worse || now.lost > before.lost;
    }
    return { worse, facts };
}

export function regressionOf(before: PdfQuality, now: PdfQuality): Regression {
    const layout = layoutRegression(before, now);
    const content = contentRegression(before, now);
    const facts = [...layout.facts, ...content.facts];
    if (now.pages !== before.pages) facts.push(`pages ${before.pages} → ${now.pages}`);
    if (before.pictures > 0 && now.pictures === 0) facts.push(`pictures ${before.pictures} → 0`);
    return { worse: layout.worse || content.worse, facts };
}
