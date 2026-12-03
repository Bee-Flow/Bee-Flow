/**
 * The hit map of a presentation: per slide the objects a person can point at
 * in a preview, each with its box as fractions of the slide, so a click on
 * any rendering of the slide maps to the ref office_inspect and office_edit
 * use ("s2/7"). Built from the file's own geometry (./deck.mts), never from a
 * renderer.
 *
 *   { packageHash?, slideSize: {cx, cy}, pages: [{ page, slide, hidden, aspect,
 *     objects: [{ ref, kind, role, label, box: [x, y, w, h], z }] }] }
 *
 * - page    1-based index among the slides a renderer shows by default (hidden
 *           slides skipped); null for a hidden slide. A renderer that exports
 *           hidden slides too maps page n to `slide` n.
 * - objects the first is always "s<n>/bg" (kind background, the whole slide,
 *           z 0): everything the layout and master draw is folded into it. Then
 *           the slide's own shapes bottom to top; a rotated shape has its
 *           bounding box, a group member its own box (a click picks the top
 *           member), empty placeholders are left out, boxes are clipped to
 *           the slide.
 * - label   English, e.g. Title “De eerste computers”, Picture 2.
 *
 * Also the 'pptx.hitmap' worker job (`run`).
 */
import type { OoxmlPackage } from '../package.mts';
import { readDeck, type Deck, type DeckShape, type Frac, type Role } from './deck.mts';
import { clipText, isShown } from './layoutText.mts';

export interface HitObject {
    ref: string;
    kind: DeckShape['kind'] | 'background';
    role: Role;
    label: string;
    box: Frac;
    z: number;
}

export interface HitPage {
    page: number | null;
    slide: number;
    hidden: boolean;
    /** Width / height of the slide. */
    aspect: number;
    objects: HitObject[];
}

export interface HitMap {
    packageHash?: string;
    slideSize: { cx: number; cy: number };
    pages: HitPage[];
}

const ROLE_WORDS: Readonly<Record<Role, string>> = Object.freeze({
    title: 'Title', subtitle: 'Subtitle', body: 'Text', picture: 'Picture', footer: 'Footer', number: 'Slide number',
    decoration: 'Shape', background: 'Background picture', table: 'Table', chart: 'Chart', media: 'Video', graphic: 'Graphic',
});

const round4 = (v: number): number => Math.round(v * 10000) / 10000;

function clipped(box: Frac): Frac | null {
    const x = Math.max(0, box[0]);
    const y = Math.max(0, box[1]);
    const w = Math.min(1, box[0] + box[2]) - x;
    const h = Math.min(1, box[1] + box[3]) - y;
    return w > 0 && h > 0 ? [round4(x), round4(y), round4(w), round4(h)] : null;
}

function labelOf(s: DeckShape, ordinal: number, total: number): string {
    const word = ROLE_WORDS[s.role];
    const text = s.text.trim().split('\n').join(' ');
    if (text && s.kind === 'text') return `${word} “${clipText(text, 24)}”`;
    return total > 1 ? `${word} ${ordinal}` : word;
}

function objectsOf(slide: Deck['slides'][number]): HitObject[] {
    const shown = slide.shapes.filter((s) => isShown(s) && (s.bbox ?? s.box));
    const totals = new Map<Role, number>();
    for (const s of shown) totals.set(s.role, (totals.get(s.role) ?? 0) + 1);
    const seen = new Map<Role, number>();
    const out: HitObject[] = [{ ref: `s${slide.number}/bg`, kind: 'background', role: 'background', label: `Slide ${slide.number} · background`, box: [0, 0, 1, 1], z: 0 }];
    for (const s of [...shown].sort((a, b) => a.z - b.z)) {
        const box = clipped((s.bbox ?? s.box) as Frac);
        if (!box) continue;
        const ordinal = (seen.get(s.role) ?? 0) + 1;
        seen.set(s.role, ordinal);
        out.push({ ref: s.ref, kind: s.kind, role: s.role, label: labelOf(s, ordinal, totals.get(s.role) ?? 1), box, z: s.z + 1 });
    }
    return out;
}

/** The hit map of a deck. */
export function buildHitMap(deck: Deck, options: { packageHash?: string } = {}): HitMap {
    const aspect = Math.round((deck.slideSize.cx / deck.slideSize.cy) * 10000) / 10000;
    let page = 0;
    const pages = deck.slides.map((slide): HitPage => {
        if (!slide.hidden) page += 1;
        return { page: slide.hidden ? null : page, slide: slide.number, hidden: slide.hidden, aspect, objects: objectsOf(slide) };
    });
    return { ...(options.packageHash ? { packageHash: options.packageHash } : {}), slideSize: { ...deck.slideSize }, pages };
}

export function run(pkg: OoxmlPackage): { result: HitMap } {
    return { result: buildHitMap(readDeck(pkg), { packageHash: pkg.sourceHash }) };
}
