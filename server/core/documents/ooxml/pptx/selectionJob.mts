/**
 * The 'pptx.selection' worker job: what a person selected in the preview of a presentation,
 * as the compact block of ./selection.mts, resolved against the package it is given.
 *
 *   args   { refs: ["s2/7", "s4/bg"], file?: "Historie.pptx v3 = latest" }
 *   result { text, known: [ref], unknown: [ref], roles: { ref: role } }
 *
 * A shape ref ("s2/7") is described by describeSelection; a slide ref ("s4/bg", the whole slide
 * as the hit map names it) gets one line per slide. A ref that names nothing in this package is
 * listed in `unknown` and left out of the block.
 */
import type { OoxmlPackage } from '../package.mts';
import { readDeck, shapeByRef, type Deck } from './deck.mts';
import { clipText } from './layoutText.mts';
import { slideTitle } from './layoutView.mts';
import { describeSelection } from './selection.mts';

export interface SelectionJobResult {
    text: string;
    known: string[];
    unknown: string[];
    roles: Record<string, string>;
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

export function run(pkg: OoxmlPackage, args: unknown): { result: SelectionJobResult } {
    const a = (args && typeof args === 'object' ? args : {}) as { refs?: unknown; file?: unknown };
    const refs = Array.isArray(a.refs) ? a.refs.filter((r): r is string => typeof r === 'string') : [];
    return { result: selectionOf(readDeck(pkg), refs, typeof a.file === 'string' ? a.file : undefined) };
}
