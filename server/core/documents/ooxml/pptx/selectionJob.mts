/**
 * The 'pptx.selection' worker job: what a person selected in the preview of a presentation,
 * as the compact block of ./selection.mts, resolved against the package it is given.
 *
 *   args   { refs: ["s2/7", "s4/bg"], file?: "Historie.pptx v3 = latest", quotes?: [{ ref, quote }] }
 *   result { text, known: [ref], unknown: [ref], roles: { ref: role }, paragraphs?: { ref: [n] } }
 *
 * A shape ref ("s2/7") is described by describeSelection; a slide ref ("s4/bg", the whole slide
 * as the hit map names it) gets one line per slide. A ref that names nothing in this package is
 * listed in `unknown` and left out of the block.
 *
 * A quote is the line the person clicked in a text box (one bullet): `paragraphs` gives per shape the numbers (from 1)
 * of its paragraphs that hold that text, so the edit guard can keep an edit to that paragraph
 * (integrations/officeEditGuards.mts). Plain string work, whitespace folded and case ignored; a quote found in no
 * paragraph scopes nothing (the whole box stays selected).
 */
import type { OoxmlPackage } from '../package.mts';
import { deckOf, shapeByRef, type Deck } from './deck.mts';
import { clipText } from './layoutText.mts';
import { slideTitle } from './layoutView.mts';
import { openPptx, type PptxModel } from './model.mts';
import { describeSelection } from './selection.mts';

export interface SelectionJobResult {
    text: string;
    known: string[];
    unknown: string[];
    roles: Record<string, string>;
    /** Per shape ref the paragraphs (numbered from 1) that hold the clicked line. */
    paragraphs?: Record<string, number[]>;
}

/** The slide number of a whole-slide ref ("s4/bg"), or 0. */
function slideOfBackgroundRef(ref: string): number {
    if (!ref.startsWith('s') || !ref.endsWith('/bg')) return 0;
    const n = Number(ref.slice(1, -3));
    return Number.isInteger(n) && n > 0 ? n : 0;
}

function slideLine(deck: Deck, n: number): string {
    const slide = deck.slides[n - 1];
    if (!slide) return '';
    const title = slideTitle(slide);
    return `s${n} whole slide${title ? ` "${clipText(title, 60)}"` : ''}${slide.hidden ? ' (hidden)' : ''}: background, layout and everything on it`;
}

/**
 * How to edit selected whole slides, in the grammar the edit engine reads (./targets.mts opSlides):
 * slide operations take "slides" (or the "s4/bg" refs themselves), shapes on them a match or refs.
 */
function wholeSlideHint(slides: readonly number[]): string {
    const spec = JSON.stringify(slides.join(','));
    return `Edit whole slides with slides:${spec} (set_background, add_shape, add_picture, set_slide_layout); shapes on them with slides:${spec} and match:{role}, or their refs.`;
}

/** The selection block for `refs` in `deck`, with which refs it found. */
export function selectionOf(deck: Deck, refs: readonly string[], file?: string): SelectionJobResult {
    const known: string[] = [];
    const unknown: string[] = [];
    const roles: Record<string, string> = {};
    const shapeRefs: string[] = [];
    const slideNumbers: number[] = [];
    for (const ref of [...new Set(refs)]) {
        const slide = slideOfBackgroundRef(ref);
        if (slide && deck.slides[slide - 1]) {
            known.push(ref);
            roles[ref] = 'slide';
            slideNumbers.push(slide);
            continue;
        }
        const shape = shapeByRef(deck, ref);
        if (shape) {
            known.push(ref);
            roles[ref] = shape.role;
            shapeRefs.push(ref);
        } else {
            unknown.push(ref);
        }
    }
    const shapeBlock = shapeRefs.length ? describeSelection(deck, shapeRefs, file ? { file } : {}) : '';
    const slideBlock = slideNumbers.length ? [
        shapeBlock ? '' : `Selection (${file ? `${clipText(file, 80)}; ` : ''}whole slides):`,
        ...slideNumbers.map((n) => slideLine(deck, n)),
        wholeSlideHint(slideNumbers),
    ].filter(Boolean).join('\n') : '';
    const text = [shapeBlock, slideBlock].filter(Boolean).join('\n');
    return { text, known, unknown, roles };
}

const BLANKS: ReadonlySet<string> = new Set([' ', '\t', '\n', '\r', '\v', '\u00a0']);

/** Whitespace folded to one space, trimmed, lower case (plain string work: the quote comes from the request). */
function folded(text: string): string {
    let out = '';
    let gap = false;
    for (const c of text.toLowerCase()) {
        if (BLANKS.has(c)) { gap = out.length > 0; continue; }
        if (gap) out += ' ';
        gap = false;
        out += c;
    }
    return out;
}

/** Per shape the paragraphs that hold the quoted line (a wrapped bullet's line is part of it). */
export function paragraphsOf(model: PptxModel, quotes: ReadonlyArray<{ ref: string; quote: string }>): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const { ref, quote } of quotes) {
        const [slidePart = '', id = ''] = ref.split('/');
        const shape = model.slides[Number(slidePart.slice(1)) - 1]?.shapes.find((s) => s.id === id);
        const line = folded(quote);
        if (!shape || !line) continue;
        const found = shape.paragraphs.flatMap((p, k) => {
            const text = folded(p.text);
            return text && (text.includes(line) || line.includes(text)) ? [k + 1] : [];
        });
        if (found.length) out[ref] = [...new Set([...(out[ref] ?? []), ...found])].sort((a, b) => a - b);
    }
    return out;
}

const quotesOf = (raw: unknown): Array<{ ref: string; quote: string }> => (Array.isArray(raw) ? raw : [])
    .filter((q): q is { ref: string; quote: string } => !!q && typeof q === 'object' && typeof (q as { ref?: unknown }).ref === 'string' && typeof (q as { quote?: unknown }).quote === 'string');

export function run(pkg: OoxmlPackage, args: unknown): { result: SelectionJobResult } {
    const a = (args && typeof args === 'object' ? args : {}) as { refs?: unknown; file?: unknown; quotes?: unknown };
    const refs = Array.isArray(a.refs) ? a.refs.filter((r): r is string => typeof r === 'string') : [];
    const model = openPptx(pkg);
    const result = selectionOf(deckOf(model), refs, typeof a.file === 'string' ? a.file : undefined);
    const quotes = quotesOf(a.quotes).filter((q) => result.known.includes(q.ref));
    const paragraphs = quotes.length ? paragraphsOf(model, quotes) : {};
    return { result: Object.keys(paragraphs).length ? { ...result, paragraphs } : result };
}
