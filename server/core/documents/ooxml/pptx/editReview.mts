/**
 * What a formatting edit did, read back from the changed presentation with the
 * read side (./deck.mts), for the changed slides only:
 *
 *   after     compact lines of the changed shapes and backgrounds (at most AFTER_LINES = 20),
 *             in the layout view's grammar, with a font legend
 *   issues    { ref, kind: 'overlap' | 'off-slide' | 'overflow' | 'contrast', detail } that the edit
 *             brought: overlaps, shapes reaching off the slide and text that likely no longer fits,
 *             each only when it was not there before; and text below its contrast on a new
 *             background or picture (./contrast.mts)
 *   changed   the refs the client highlights ("s2/7", "s3/bg")
 */
import type { OoxmlPackage } from '../package.mts';
import { backgroundLabel } from './background.mts';
import { contrastIssues, textContrastIssues } from './contrast.mts';
import { readDeck, shapeByRef, type Deck } from './deck.mts';
import type { EditChanges } from './editContext.mts';
import { FontLegend, shapeLine } from './layoutText.mts';

export const AFTER_LINES = 20;

export interface ReviewIssue { ref: string; kind: 'overlap' | 'off-slide' | 'overflow' | 'contrast'; detail: string }

export interface EditReview {
    after: string[];
    issues: ReviewIssue[];
    changed: string[];
}

const byPosition = (a: string, b: string): number => {
    const [sa, ia] = a.slice(1).split('/');
    const [sb, ib] = b.slice(1).split('/');
    return Number(sa) - Number(sb) || Number(ia) - Number(ib) || (ia ?? '').localeCompare(ib ?? '');
};

function newFacts(before: Deck, after: Deck, slides: readonly number[]): ReviewIssue[] {
    const out: ReviewIssue[] = [];
    for (const n of slides) {
        const was = before.slides[n - 1]?.facts;
        const now = after.slides[n - 1]?.facts;
        if (!now) continue;
        const pairKey = (p: readonly string[]): string => [...p].sort().join('×');
        const oldPairs = new Set((was?.overlaps ?? []).map(pairKey));
        for (const pair of now.overlaps) if (!oldPairs.has(pairKey(pair))) out.push({ ref: pair[0], kind: 'overlap', detail: `${pair[0]} and ${pair[1]} overlap.` });
        for (const ref of now.offSlide) if (!was?.offSlide.includes(ref)) out.push({ ref, kind: 'off-slide', detail: `${ref} reaches outside the slide.` });
        for (const ref of now.overflow) if (!was?.overflow.includes(ref)) out.push({ ref, kind: 'overflow', detail: `the text of ${ref} likely does not fit its box; make the box larger or the text smaller.` });
    }
    return out;
}

function afterLines(deck: Deck, refs: readonly string[], backgrounds: readonly number[]): string[] {
    const fonts = new FontLegend();
    const lines: string[] = [];
    const room = AFTER_LINES - 2;
    let left = 0;
    for (const n of backgrounds) {
        const slide = deck.slides[n - 1];
        if (!slide) continue;
        if (lines.length < room) lines.push(`s${n} bg ${backgroundLabel(slide.background, n)}`);
        else left += 1;
    }
    for (const ref of refs) {
        const shape = shapeByRef(deck, ref);
        if (!shape) continue;
        if (lines.length < room) lines.push(shapeLine(shape, ['box', 'format'], fonts));
        else left += 1;
    }
    if (left) lines.push(`… and ${left} more changed objects`);
    return fonts.size ? [...lines, fonts.line()] : lines;
}

/** Shapes a new picture of this edit lies behind: the picture check speaks for them. */
function overPictures(deck: Deck, changes: EditChanges): Set<string> {
    const out = new Set<string>();
    for (const look of changes.looks) {
        if (!look.image) continue;
        const [lx, ly, lw, lh] = look.box;
        for (const s of deck.slides[look.slide - 1]?.shapes ?? []) {
            const b = s.bbox ?? s.box;
            if (b && b[0] < lx + lw && lx < b[0] + b[2] && b[1] < ly + lh && ly < b[1] + b[3] && (look.z === undefined || s.z > look.z)) out.add(s.ref);
        }
    }
    return out;
}

/** Read the changed package back and describe the edit. */
export function reviewEdit(pkg: OoxmlPackage, before: Deck, changes: EditChanges): EditReview {
    const deck = readDeck(pkg);
    const slides = [...changes.slides].sort((a, b) => a - b);
    const refs = [...changes.refs].sort(byPosition);
    const backgrounds = [...changes.backgrounds].sort((a, b) => a - b);
    const pictures = contrastIssues(deck, changes.looks);
    const plain = textContrastIssues(deck, changes.refs, changes.backgrounds, overPictures(deck, changes));
    const issues: ReviewIssue[] = [...newFacts(before, deck, slides), ...pictures, ...plain];
    return { after: afterLines(deck, refs, backgrounds), issues, changed: [...refs, ...backgrounds.map((n) => `s${n}/bg`)] };
}
