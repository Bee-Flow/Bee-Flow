/**
 * Layout facts a model needs to restyle a deck without seeing it:
 *   guessRoles      a role per shape: from the placeholder type, else from the
 *                   shape (a full-slide picture is the background, a small one
 *                   decoration; a short low text box a footer or the number;
 *                   the largest, highest short text the title; the rest body)
 *   slideFacts      per slide the margins to each edge, overlapping shapes
 *                   (more than 5% of the smaller one), shapes reaching off the
 *                   slide, and text that likely does not fit its box
 *   consistencyOf   across slides the distinct boxes per role
 * Works on the plain shapes of ./deck.mts; boxes are fractions of the slide.
 */
import type { DeckShape, Frac, Role } from './deck.mts';

const PLACEHOLDER_ROLES: Readonly<Record<string, Role>> = Object.freeze({
    title: 'title', ctrTitle: 'title', subTitle: 'subtitle', body: 'body', obj: 'body', pic: 'picture',
    dt: 'footer', ftr: 'footer', sldNum: 'number', chart: 'chart', tbl: 'table', media: 'media', dgm: 'graphic', clipArt: 'picture',
});
const KIND_ROLES: Readonly<Partial<Record<DeckShape['kind'], Role>>> = Object.freeze({ table: 'table', chart: 'chart', media: 'media', graphic: 'graphic', connector: 'decoration' });

/** Roles that carry the slide's content (margins, overlaps and consistency are about these). */
export const CONTENT_ROLES: ReadonlySet<Role> = new Set(['title', 'subtitle', 'body', 'picture', 'table', 'chart', 'media', 'graphic']);

const area = (b: Frac): number => b[2] * b[3];
const outer = (s: DeckShape): Frac | undefined => s.bbox ?? s.box;

function pictureRole(box: Frac | undefined): Role {
    if (!box) return 'picture';
    const covered = (Math.min(1, box[0] + box[2]) - Math.max(0, box[0])) * (Math.min(1, box[1] + box[3]) - Math.max(0, box[1]));
    if (covered >= 0.95) return 'background';
    return area(box) < 0.02 ? 'decoration' : 'picture';
}

/** A short text low on the slide in small type: a footer, or the number when it is a slide number. */
function footerRole(s: DeckShape, box: Frac): Role | undefined {
    const text = s.text.trim();
    const low = box[1] >= 0.85 && box[3] <= 0.1;
    const small = (s.look?.size ?? 12) <= 14;
    if (s.slideNumberField || (low && small && text.length <= 4 && [...text].every((c) => c >= '0' && c <= '9'))) return 'number';
    return low && small && text.length <= 120 ? 'footer' : undefined;
}

function titleCandidate(shapes: readonly DeckShape[]): DeckShape | undefined {
    const candidates = shapes.filter((s) => s.role === 'body' && !s.placeholder && s.box && s.text.trim() && s.text.length <= 150 && (s.box[1] < 0.4));
    let best: DeckShape | undefined;
    for (const s of candidates) {
        const size = s.look?.size ?? 0;
        const bestSize = best?.look?.size ?? -1;
        if (!best || size > bestSize || (size === bestSize && (s.box as Frac)[1] < (best.box as Frac)[1])) best = s;
    }
    if (!best) return undefined;
    const others = shapes.filter((s) => s !== best && s.role === 'body' && s.text.trim());
    const larger = others.every((s) => (s.look?.size ?? 0) < (best.look?.size ?? 0) || ((s.box?.[1] ?? 1) > (best.box?.[1] ?? 0)));
    return larger ? best : undefined;
}

/** Fill in `role` on the shapes of one slide. */
export function guessRoles(shapes: DeckShape[]): void {
    for (const s of shapes) {
        const fromPlaceholder = s.placeholder ? PLACEHOLDER_ROLES[s.placeholder.type] : undefined;
        if (s.kind === 'picture') s.role = fromPlaceholder === 'picture' ? 'picture' : pictureRole(outer(s));
        else if (KIND_ROLES[s.kind]) s.role = KIND_ROLES[s.kind] as Role;
        else if (fromPlaceholder) s.role = fromPlaceholder;
        else if (!s.text.trim()) s.role = s.fill === 'picture' ? pictureRole(outer(s)) : 'decoration';
        else s.role = (outer(s) && footerRole(s, outer(s) as Frac)) || 'body';
    }
    if (!shapes.some((s) => s.role === 'title')) {
        const title = titleCandidate(shapes);
        if (title) title.role = 'title';
    }
}

export interface SlideFacts {
    /** Distance of the content to the left, top, right and bottom edge, as fractions. */
    margins?: [number, number, number, number];
    /** Pairs of refs whose boxes overlap by more than 5% of the smaller one. */
    overlaps: Array<[string, string]>;
    /** Refs of shapes reaching outside the slide. */
    offSlide: string[];
    /** Refs of text shapes whose text likely does not fit. */
    overflow: string[];
}

function overlap(a: Frac, b: Frac): number {
    const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
    const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
    return w > 0 && h > 0 ? w * h : 0;
}

const EMU_PER_PT = 12700;

/** Lines the text needs (average glyph half the type size wide) against the lines the box holds. */
export function likelyOverflows(s: DeckShape, size: { cx: number; cy: number }): boolean {
    if (!s.box || !s.look?.size || s.autofit === 'shrink' || s.autofit === 'grow' || !s.text.trim()) return false;
    const pt = s.look.size;
    const width = (s.box[2] * size.cx) / EMU_PER_PT - 14.4;
    const height = (s.box[3] * size.cy) / EMU_PER_PT - 7.2;
    if (width <= 0 || height <= 0) return true;
    const perLine = Math.max(1, Math.floor(width / (pt * 0.5)));
    const lines = s.text.split('\n').reduce((n, p) => n + Math.max(1, Math.ceil(p.length / perLine)), 0);
    return lines * pt * 1.2 > height * 1.15;
}

function marginsOf(boxes: readonly Frac[]): SlideFacts['margins'] {
    if (!boxes.length) return undefined;
    const left = Math.min(...boxes.map((b) => b[0]));
    const top = Math.min(...boxes.map((b) => b[1]));
    const right = 1 - Math.max(...boxes.map((b) => b[0] + b[2]));
    const bottom = 1 - Math.max(...boxes.map((b) => b[1] + b[3]));
    return [left, top, right, bottom];
}

/** The facts of one slide. */
export function slideFacts(shapes: readonly DeckShape[], size: { cx: number; cy: number }): SlideFacts {
    const placed = shapes.filter((s) => outer(s) && !(s.placeholder && !s.text.trim() && s.kind === 'text'));
    const content = placed.filter((s) => CONTENT_ROLES.has(s.role));
    const facts: SlideFacts = { overlaps: [], offSlide: [], overflow: [] };
    const margins = marginsOf(content.map((s) => outer(s) as Frac));
    if (margins) facts.margins = margins;
    const checked = placed.filter((s) => s.role !== 'background' && s.role !== 'decoration');
    for (let i = 0; i < checked.length; i += 1) {
        for (let j = i + 1; j < checked.length; j += 1) {
            const [a, b] = [checked[i] as DeckShape, checked[j] as DeckShape];
            if (a.group && a.group === b.group) continue;
            const [ba, bb] = [outer(a) as Frac, outer(b) as Frac];
            if (overlap(ba, bb) > 0.05 * Math.min(area(ba), area(bb))) facts.overlaps.push([a.ref, b.ref]);
        }
    }
    for (const s of placed) {
        const b = outer(s) as Frac;
        if (b[0] < -0.01 || b[1] < -0.01 || b[0] + b[2] > 1.01 || b[1] + b[3] > 1.01) facts.offSlide.push(s.ref);
        if (likelyOverflows(s, size)) facts.overflow.push(s.ref);
    }
    return facts;
}

export interface RoleBoxes {
    role: Role;
    /** Distinct boxes (whole percent) with the slides that use each, most used first. */
    boxes: Array<{ box: Frac; slides: number[] }>;
}

const CONSISTENCY_ROLES: readonly Role[] = ['title', 'subtitle', 'body', 'picture', 'footer', 'number'];

/** Distinct boxes per role across the slides. */
export function consistencyOf(slides: ReadonlyArray<{ number: number; shapes: readonly DeckShape[] }>): RoleBoxes[] {
    const out: RoleBoxes[] = [];
    for (const role of CONSISTENCY_ROLES) {
        const byKey = new Map<string, { box: Frac; slides: number[] }>();
        for (const slide of slides) {
            for (const s of slide.shapes) {
                const box = outer(s);
                if (s.role !== role || !box || (s.kind === 'text' && !s.text.trim())) continue;
                const rounded = box.map((v) => Math.round(v * 100)) as Frac;
                const key = rounded.join(',');
                const entry = byKey.get(key) ?? { box: rounded, slides: [] };
                if (!entry.slides.includes(slide.number)) entry.slides.push(slide.number);
                byKey.set(key, entry);
            }
        }
        if (byKey.size) out.push({ role, boxes: [...byKey.values()].sort((a, b) => b.slides.length - a.slides.length) });
    }
    return out;
}
