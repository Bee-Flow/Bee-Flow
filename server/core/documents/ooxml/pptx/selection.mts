/**
 * The selection block for the per-turn prompt: what the person selected in a
 * presentation, resolved by the server, so the model needs no inspect call.
 *
 *   Selection (Historie.pptx v3 = latest; slide 33.9×19.1 cm 16:9; box = x,y,w,h % of slide):
 *   s2/2 title "1956: De eerste computer" box 4,5,92,12 f1 fit=shrink
 *   fonts: f1 Arial 28 bold #1F2937 left
 *   near: s2/3 body 4,22,54,62 · s3 same
 *   same role elsewhere: title on s1,s5-s9: box 4,5,92,12 f1, except s9 (10,30,80,20)
 *   note: s4/7 differs from the other selected titles (box, size)
 *   Edit with target {refs:["s2/2"]}.
 *
 * Pure: takes the deck of ./deck.mts and the refs; unknown refs are listed.
 */
import { shapeByRef, type Deck, type DeckShape, type DeckSlide } from './deck.mts';
import { clipText, FontLegend, isShown, nearEntry, roundBox, shapeLine, sizeText, slideList, type Field } from './layoutText.mts';

const FIELDS: readonly Field[] = ['box', 'format'];
const NEAR_PER_SLIDE = 4;

function nearLine(deck: Deck, picked: readonly DeckShape[]): string {
    const parts: string[] = [];
    let previous = '';
    for (const n of [...new Set(picked.map((s) => s.slide))].sort((a, b) => a - b)) {
        const others = (deck.slides[n - 1] as DeckSlide).shapes.filter((s) => isShown(s) && !picked.includes(s) && s.role !== 'background').slice(0, NEAR_PER_SLIDE);
        if (!others.length) continue;
        const signature = others.map((s) => `${s.role} ${s.box ? roundBox(s.box) : ''}`).join('|');
        parts.push(signature === previous ? `s${n} same` : others.map(nearEntry).join(' · '));
        previous = signature;
    }
    return parts.length ? `near: ${parts.join(' · ')}` : '';
}

function lookKey(s: DeckShape, fonts: FontLegend): string {
    return s.look ? fonts.key(s.look) : '';
}

function sameRoleLine(deck: Deck, picked: readonly DeckShape[], fonts: FontLegend): string {
    const selectedSlides = new Set(picked.map((s) => s.slide));
    const parts: string[] = [];
    for (const role of [...new Set(picked.map((s) => s.role))]) {
        const others = deck.slides.filter((sl) => !selectedSlides.has(sl.number)).flatMap((sl) => sl.shapes.filter((s) => s.role === role && isShown(s) && s.box));
        if (!others.length) continue;
        const groups = new Map<string, DeckShape[]>();
        for (const s of others) {
            const key = `${roundBox(s.box as NonNullable<DeckShape['box']>)} ${lookKey(s, fonts)}`.trim();
            groups.set(key, [...(groups.get(key) ?? []), s]);
        }
        const ranked = [...groups].sort((a, b) => b[1].length - a[1].length);
        const [baseKey] = ranked[0] as [string, DeckShape[]];
        const [box, font] = baseKey.split(' ');
        const except = ranked.slice(1).flatMap(([key, shapes]) => shapes.map((s) => `s${s.slide} (${key})`));
        const exceptText = except.length ? `, except ${except.slice(0, 3).join(', ')}${except.length > 3 ? ` +${except.length - 3}` : ''}` : '';
        parts.push(`${role} on ${slideList(others.map((s) => s.slide))}: box ${box}${font ? ` ${font}` : ''}${exceptText}`);
    }
    return parts.length ? `same role elsewhere: ${parts.join('; ')}` : '';
}

function differences(a: DeckShape, b: DeckShape): string[] {
    const out: string[] = [];
    if (a.box && b.box && roundBox(a.box) !== roundBox(b.box)) out.push('box');
    for (const prop of ['face', 'size', 'bold', 'color'] as const) if (a.look?.[prop] !== b.look?.[prop]) out.push(prop);
    return out;
}

function noteLine(picked: readonly DeckShape[], fonts: FontLegend): string {
    const notes: string[] = [];
    for (const role of [...new Set(picked.map((s) => s.role))]) {
        const same = picked.filter((s) => s.role === role);
        if (same.length < 2) continue;
        const bySig = new Map<string, DeckShape[]>();
        for (const s of same) {
            const sig = `${s.box ? roundBox(s.box) : ''} ${lookKey(s, fonts)}`;
            bySig.set(sig, [...(bySig.get(sig) ?? []), s]);
        }
        if (bySig.size < 2) continue;
        const majority = [...bySig.values()].sort((a, b) => b.length - a.length)[0] as DeckShape[];
        const reference = majority[0] as DeckShape;
        for (const s of same.filter((x) => !majority.includes(x))) notes.push(`${s.ref} differs from the other selected ${role}s (${differences(s, reference).join(', ')})`);
    }
    return notes.length ? `note: ${notes.join('; ')}` : '';
}

export interface SelectionOptions {
    /** How the file is named in the block, e.g. "Historie.pptx v3 = latest". */
    file?: string;
}

/** The compact selection block for `refs` ("s2/7") in `deck`; '' when no ref names a shape. */
export function describeSelection(deck: Deck, refs: readonly string[], options: SelectionOptions = {}): string {
    const picked = [...new Set(refs)].map((r) => shapeByRef(deck, r)).filter((s): s is DeckShape => Boolean(s));
    const unknown = refs.filter((r) => !shapeByRef(deck, r));
    if (!picked.length) return unknown.length ? `Selection: no shape found for ${unknown.join(', ')}.` : '';
    const fonts = new FontLegend();
    const head = `Selection (${options.file ? `${clipText(options.file, 80)}; ` : ''}slide ${sizeText(deck.slideSize)}; box = x,y,w,h % of slide):`;
    const shapes = picked.map((s) => shapeLine(s, FIELDS, fonts));
    const near = nearLine(deck, picked);
    const sameRole = sameRoleLine(deck, picked, fonts);
    const note = noteLine(picked, fonts);
    return [
        head, ...shapes, fonts.line(), near, sameRole, note,
        unknown.length ? `not found: ${unknown.join(', ')}` : '',
        `Edit with target {refs:${JSON.stringify(picked.map((s) => s.ref))}}.`,
    ].filter(Boolean).join('\n');
}
