/**
 * What a formatting edit did, read back from the changed presentation with the
 * read side (./deck.mts), for the changed slides only:
 *
 *   after     compact lines of the changed shapes and backgrounds (at most AFTER_LINES = 20),
 *             in the layout view's grammar, with a font legend
 *   issues    { ref, kind: 'overlap' | 'off-slide' | 'overflow' | 'contrast', detail } that the edit
 *             brought: text a new or changed picture shape now lies over (which picture, how much of
 *             the text's box; a full-slide picture too), overlaps, shapes reaching off the slide and
 *             text that likely no longer fits, each only when it was not there before; and text below
 *             its contrast on a new background or picture (./contrast.mts)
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

const pairKey = (p: readonly string[]): string => [...p].sort().join('×');

/** `skip`: overlap pairs already said another way (a picture over text). */
function newFacts(before: Deck, after: Deck, slides: readonly number[], skip: ReadonlySet<string>): ReviewIssue[] {
    const out: ReviewIssue[] = [];
    for (const n of slides) {
        const now = after.slides[n - 1]?.facts;
        if (now) out.push(...slideNewFacts(before.slides[n - 1]?.facts, now, skip));
    }
    return out;
}

type Facts = NonNullable<Deck['slides'][number]['facts']>;

function slideNewFacts(was: Facts | undefined, now: Facts, skip: ReadonlySet<string>): ReviewIssue[] {
    const out: ReviewIssue[] = [];
    const oldPairs = new Set((was?.overlaps ?? []).map(pairKey));
    for (const pair of now.overlaps) if (!oldPairs.has(pairKey(pair)) && !skip.has(pairKey(pair))) out.push({ ref: pair[0], kind: 'overlap', detail: `${pair[0]} and ${pair[1]} overlap.` });
    for (const ref of now.offSlide) if (!was?.offSlide.includes(ref)) out.push({ ref, kind: 'off-slide', detail: `${ref} reaches outside the slide.` });
    for (const ref of now.overflow) if (!was?.overflow.includes(ref)) out.push({ ref, kind: 'overflow', detail: `the text of ${ref} likely does not fit its box; make the box larger or the text smaller.` });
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

/** Share of a text box a picture must cover to count as covering it. */
const COVERED_SHARE = 0.1;

/**
 * Text a new or changed picture shape now lies over (it is painted after the text): which picture, which text, how
 * much of the text's box. A background never covers (it is painted first).
 */
function coveredText(deck: Deck, looks: EditChanges['looks'], said: Set<string>): ReviewIssue[] {
    const out: ReviewIssue[] = [];
    for (const look of looks) {
        if (!look.image || look.z === undefined || look.z < 0) continue;
        for (const s of deck.slides[look.slide - 1]?.shapes ?? []) {
            const share = coveredShare(look, s);
            if (share < COVERED_SHARE) continue;
            const what = look.ref ? `the picture ${look.ref}` : `a picture on slide ${look.slide}`;
            if (look.ref) said.add(pairKey([look.ref, s.ref]));
            out.push({ ref: s.ref, kind: 'overlap', detail: `${what} lies over ${Math.round(share * 100)}% of the text of ${s.ref} (${s.role}); move it, send it to the back or use set_background.` });
        }
    }
    return out;
}

/** How much of a text shape's box a picture painted after it covers (0 for no text, the picture itself, or text above it). */
function coveredShare(look: EditChanges['looks'][number], s: Deck['slides'][number]['shapes'][number]): number {
    const b = s.bbox ?? s.box;
    if (!b || s.ref === look.ref || !s.text.trim() || look.z === undefined || s.z >= look.z) return 0;
    const [lx, ly, lw, lh] = look.box;
    const w = Math.min(b[0] + b[2], lx + lw) - Math.max(b[0], lx);
    const h = Math.min(b[1] + b[3], ly + lh) - Math.max(b[1], ly);
    return w > 0 && h > 0 ? (w * h) / Math.max(1e-9, b[2] * b[3]) : 0;
}

/** Read the changed package back and describe the edit. */
export function reviewEdit(pkg: OoxmlPackage, before: Deck, changes: EditChanges): EditReview {
    const deck = readDeck(pkg);
    const slides = [...changes.slides].sort((a, b) => a - b);
    const refs = [...changes.refs].sort(byPosition);
    const backgrounds = [...changes.backgrounds].sort((a, b) => a - b);
    const pictures = contrastIssues(deck, changes.looks);
    const plain = textContrastIssues(deck, changes.refs, changes.backgrounds, overPictures(deck, changes));
    const said = new Set<string>();
    const covered = coveredText(deck, changes.looks, said);
    const issues: ReviewIssue[] = [...covered, ...newFacts(before, deck, slides, said), ...pictures, ...plain];
    return { after: afterLines(deck, refs, backgrounds), issues, changed: [...refs, ...backgrounds.map((n) => `s${n}/bg`)] };
}
