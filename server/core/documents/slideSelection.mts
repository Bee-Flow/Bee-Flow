/**
 * Text the person selected in a presentation open beside the chat (the slides form of the deck editor, or
 * its outline as text): which slide, which field and the words themselves. The chat request carries it as
 * `sidePanelDocument.slideSelection`; the direct chat's note (./sidePanelDocumentContext.js) then tells the
 * model what "this" means, so a request like "make this shorter" changes that text and no other slide.
 *
 *   normaliseSlideSelection(raw)    the request's value, shape-checked; null when it is not one
 *   slideSelectionNote(outline, s)  the sentence for the prompt; '' when the slide is not in the outline
 *
 * Slides are counted as the editor counts them: the cover title is slide 0 (`field: 'cover'`), then every
 * "## " heading (and a "# " after the cover, or a rule with content after it) starts the next slide.
 * Plain string work over the outline; the request body is untrusted and every value is capped.
 */

export type SlideField = 'cover' | 'title' | 'point' | 'outline';

export interface SlideSelection {
    /** 0: the cover title; 1…: the slides of the outline, in order. */
    slide: number;
    field: SlideField;
    /** Which point of the slide (from 1), for a point only. */
    point?: number;
    /** The selected words. */
    text: string;
    /** The whole field (or outline line) the words were selected in. */
    line?: string;
}

const FIELDS: ReadonlySet<string> = new Set(['cover', 'title', 'point', 'outline']);
const MAX_SLIDE = 1000;
const MAX_TEXT = 1000;
const NOTE_TEXT = 400;

const singleLine = (v: string, max: number): string => v.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
const isWhole = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

/** The request's slide selection, or null when it is not a well-formed one. */
export function normaliseSlideSelection(raw: unknown): SlideSelection | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const sent = raw as Record<string, unknown>;
    if (!isWhole(sent.slide, MAX_SLIDE) || typeof sent.field !== 'string' || !FIELDS.has(sent.field)) return null;
    if (typeof sent.text !== 'string') return null;
    const text = singleLine(sent.text, MAX_TEXT);
    if (!text) return null;
    const out: SlideSelection = { slide: sent.slide, field: sent.field as SlideField, text };
    if (out.field === 'point' && isWhole(sent.point, MAX_SLIDE) && sent.point > 0) out.point = sent.point;
    const line = typeof sent.line === 'string' ? singleLine(sent.line, MAX_TEXT) : '';
    if (line) out.line = line;
    return out;
}

const isFence = (line: string): string | null => {
    const t = line.trim();
    const mark = t.startsWith('```') ? '`' : t.startsWith('~~~') ? '~' : '';
    if (!mark) return null;
    let n = 0;
    while (t[n] === mark) n += 1;
    return n >= 3 ? t.slice(0, n) : null;
};

const isRule = (line: string): boolean => {
    const t = line.trim();
    return t.length >= 3 && ['-', '*', '_'].includes(t[0] as string) && [...t].every((c) => c === t[0]);
};

const headingText = (line: string, hashes: number): string | null => {
    const prefix = '#'.repeat(hashes);
    if (!line.startsWith(prefix) || line[hashes] === '#') return null;
    const rest = line.slice(hashes);
    if (!rest.trim()) return hashes === 1 ? '' : null;
    return rest[0] === ' ' || rest[0] === '\t' ? rest.trim() : null;
};

/** The fence open after this line, given the one open before it. */
function fenceAfter(line: string, open: string | null): string | null {
    const marker = isFence(line);
    if (!marker) return open;
    if (!open) return marker;
    return marker.startsWith(open) && line.trim() === marker ? null : open;
}

/** The heading of a line (outside a fence, after the cover) that starts a slide ('' for a rule); null when it starts none. */
function slideHeading(line: string): string | null {
    const h2 = headingText(line, 2);
    if (h2 !== null) return h2;
    const h1 = headingText(line, 1);
    if (h1 !== null && line.trim() !== '#') return h1;
    return isRule(line) ? '' : null;
}

interface SlideBlock { heading: string; lines: string[] }

/** The outline's slides with their headings and lines, as the editor slices them. */
export function slideBlocks(outline: string): SlideBlock[] {
    const blocks: SlideBlock[] = [];
    let fence: string | null = null;
    let titled = false;
    for (const line of String(outline ?? '').replace(/\r\n?/g, '\n').split('\n')) {
        const inFence = fence !== null;
        fence = fenceAfter(line, fence);
        if (!inFence && !titled && !blocks.length && headingText(line, 1) !== null) { titled = true; continue; }
        const heading = inFence ? null : slideHeading(line);
        if (heading !== null) blocks.push({ heading, lines: [] });
        else blocks[blocks.length - 1]?.lines.push(line);
    }
    // A rule with nothing after it before the next heading is a line of the slide above, not a slide.
    return blocks.filter((b) => !(b.heading === '' && b.lines.every((l) => !l.trim())));
}

const quoted = (v: string): string => `"${singleLine(v, NOTE_TEXT).replace(/"/g, '\'')}"`;

function placeOf(sel: SlideSelection, heading: string): string {
    if (sel.field === 'cover') return 'the title of the presentation (its "# " line)';
    const slide = `slide ${sel.slide}${heading ? ` (${quoted(heading)})` : ''}`;
    if (sel.field === 'title') return `the heading of ${slide}`;
    if (sel.field === 'point') return sel.point ? `point ${sel.point} of ${slide}` : `a point of ${slide}`;
    return slide;
}

/** The outline line the selection is in, when the outline still holds it. */
function lineOf(outline: string, sel: SlideSelection, block: SlideBlock | null): string {
    if (!sel.line) return '';
    const lines = block ? block.lines : String(outline).split('\n');
    const found = lines.find((l) => l.includes(sel.line as string));
    if (found) return found.trim();
    return block && sel.field === 'title' && block.heading.includes(sel.line) ? `## ${block.heading}` : '';
}

/** What the prompt says about the selection; '' when its slide is not in this outline. */
export function slideSelectionNote(outline: string, sel: SlideSelection | null | undefined): string {
    if (!sel) return '';
    const blocks = slideBlocks(outline);
    if (sel.field !== 'cover' && (sel.slide < 1 || sel.slide > blocks.length)) return '';
    const block = sel.field === 'cover' ? null : blocks[sel.slide - 1] ?? null;
    const line = lineOf(outline, sel, block);
    const where = line ? ` (its line in the outline: ${quoted(line)})` : '';
    return ` The user selected ${quoted(sel.text)} in ${placeOf(sel, block?.heading ?? '')}${where}.`
        + ' A request about "this", "it" or "the selection" means only that text: change it with document_edit, find_text copied from that line,'
        + ' and leave the other slides as they are.';
}
