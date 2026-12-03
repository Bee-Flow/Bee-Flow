/**
 * Which shapes a PowerPoint formatting operation changes. One ref grammar, the
 * same as the layout view and the selection block print:
 *
 *   refs: ["s2/7", "s3/7"]                       slide 2 shape 7 and slide 3 shape 7 (a group's id
 *                                                names the group, for geometry)
 *   slides: "2-8" | "2,4" | "all" | 3, match: { role?, name?, placeholder? }
 *                                                every shape on those slides that matches (empty
 *                                                placeholders, which draw nothing, are left out)
 *   slide + shape (id or name)                   one shape, as set_shape_text names it
 *
 * A `target` object holding these keys works too. The expansion is capped by
 * OFFICE_EDIT_MAX_TARGETS; refs that name nothing refuse the operation.
 */
import { A_NS } from '../runText.mts';
import { attributeValue, childElements, descendants, firstChild, type XmlElement } from '../xmlSpans.mts';
import type { DeckShape, DeckSlide } from './deck.mts';
import type { PptxEditContext } from './editContext.mts';
import { selectSlides } from './inspect.mts';
import { isShown } from './layoutText.mts';
import { P_NS, type PptxGroup, type PptxShape, type PptxSlide } from './model.mts';
import type { OpArgs } from './opArgs.mts';
import { readXfrm, type Xfrm } from './shapeProps.mts';

export interface ShapeTarget { kind: 'shape'; slide: PptxSlide; shape: PptxShape; ref: string; deck: DeckShape | undefined }
export interface GroupTarget { kind: 'group'; slide: PptxSlide; el: XmlElement; id: string; name: string; ref: string; xfrm: Xfrm | undefined; parent: PptxGroup | undefined }
export type Target = ShapeTarget | GroupTarget;

type Source = Record<string, unknown>;

/** The keys that name targets: the operation's own, or those of its `target` object. */
export function targetSource(op: Record<string, unknown>): Source {
    const t = op.target;
    return t && typeof t === 'object' && !Array.isArray(t) ? { ...op, ...(t as Source) } : op;
}

/** The slides a spec names ("2-8", "2,4", "all", 3); undefined after a refusal. */
export function slidesOf(ctx: PptxEditContext, spec: unknown, a: OpArgs): PptxSlide[] | undefined {
    if (spec === 'all') return ctx.model.slides;
    const text = typeof spec === 'number' ? String(spec) : typeof spec === 'string' ? spec.trim() : '';
    if (!text) return a.fail('"slides" is needed: "all", a slide number or a range such as "2-8".');
    const slides = selectSlides(ctx.model, text);
    const total = ctx.model.slides.length;
    if (!slides.length) return a.fail(`"slides" ${JSON.stringify(spec)} names no slide; this presentation has ${total} slide${total === 1 ? '' : 's'}.`);
    return slides;
}

/** The slide number of a whole-slide ref ("s4/bg", as the hit map and the selection name a slide), or 0. */
export function wholeSlideOf(ref: unknown): number {
    if (typeof ref !== 'string' || !ref.startsWith('s') || !ref.endsWith('/bg')) return 0;
    const n = Number(ref.slice(1, -3));
    return Number.isInteger(n) && n > 0 ? n : 0;
}

const refsIn = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []);

/**
 * The slides an operation on whole slides names (set_background, add_shape, add_picture,
 * set_slide_layout): "slides" or "slide", in the operation or its `target`, or whole-slide refs
 * ("refs": ["s4/bg"]). Nothing named: every slide when `all`, else a refusal.
 */
export function opSlides(ctx: PptxEditContext, a: OpArgs, options: { all?: boolean } = {}): PptxSlide[] | undefined {
    const src = targetSource(a.op);
    const spec = src.slides ?? src.slide;
    if (spec !== undefined && spec !== null) return slidesOf(ctx, spec, a);
    const refs = refsIn(src.refs);
    if (refs.length) {
        const numbers = refs.map(wholeSlideOf);
        if (numbers.some((n) => !n)) return a.fail(`this operation works on whole slides: name them with "slides" ("4", "2-8", "all") or with whole-slide refs such as "s4/bg", not with shape refs.`);
        return slidesOf(ctx, [...new Set(numbers)].join(','), a);
    }
    return options.all ? ctx.model.slides : slidesOf(ctx, undefined, a);
}

function deckShapeOf(ctx: PptxEditContext, slide: PptxSlide, id: string): DeckShape | undefined {
    return ctx.deck.slides[slide.number - 1]?.shapes.find((s) => s.id === id);
}

function groupElement(slide: PptxSlide, id: string): XmlElement | undefined {
    for (const el of descendants(slide.doc.root, 'grpSp', P_NS)) {
        const nv = firstChild(el, 'nvGrpSpPr', P_NS);
        const cNvPr = nv ? firstChild(nv, 'cNvPr', P_NS) : undefined;
        if (cNvPr && attributeValue(cNvPr, 'id') === id) return el;
    }
    return undefined;
}

function groupTarget(slide: PptxSlide, id: string): GroupTarget | undefined {
    const el = groupElement(slide, id);
    if (!el) return undefined;
    let chain: PptxGroup | undefined;
    for (const s of slide.shapes) for (let g = s.group; g && !chain; g = g.parent) if (g.id === id) chain = g;
    const grpSpPr = firstChild(el, 'grpSpPr', P_NS);
    const nv = firstChild(el, 'nvGrpSpPr', P_NS);
    const cNvPr = nv ? firstChild(nv, 'cNvPr', P_NS) : undefined;
    return {
        kind: 'group', slide, el, id, name: (cNvPr && attributeValue(cNvPr, 'name')) || `Group ${id}`, ref: `s${slide.number}/${id}`,
        xfrm: chain?.xfrm ?? readXfrm(grpSpPr ? firstChild(grpSpPr, 'xfrm', A_NS) : undefined), parent: chain?.parent,
    };
}

function shapeTarget(ctx: PptxEditContext, slide: PptxSlide, shape: PptxShape): ShapeTarget {
    return { kind: 'shape', slide, shape, ref: `s${slide.number}/${shape.id}`, deck: deckShapeOf(ctx, slide, shape.id) };
}

/** One ref: its shape (or group, for geometry), a sentence for a group that cannot be named so, or null. */
function oneRef(ctx: PptxEditContext, ref: string, groups: boolean): Target | string | null {
    const slash = ref.indexOf('/');
    const n = ref.startsWith('s') && slash > 1 ? Number(ref.slice(1, slash)) : Number.NaN;
    const slide = Number.isInteger(n) ? ctx.model.slides[n - 1] : undefined;
    const id = slash > 0 ? ref.slice(slash + 1) : '';
    if (!slide || !id) return null;
    if (id === 'bg') return `${ref} is the whole of slide ${n}. For its background use set_background {"slides":"${n}"}; for shapes on it use {"slides":"${n}","match":{"role":…}} or their refs.`;
    const shape = slide.shapes.find((s) => s.id === id);
    if (shape) return shapeTarget(ctx, slide, shape);
    if (!groupElement(slide, id)) return null;
    if (groups) return groupTarget(slide, id) ?? null;
    const members = slide.shapes.filter((s) => s.group?.id === id).map((s) => `s${slide.number}/${s.id}`).join(', ');
    return `${ref} is a group; name its shapes (${members}), or move the whole group with set_geometry.`;
}

function byRefs(ctx: PptxEditContext, refs: unknown[], a: OpArgs, groups: boolean): Target[] | undefined {
    const out: Target[] = [];
    const unknown: string[] = [];
    for (const raw of refs) {
        const ref = typeof raw === 'string' ? raw.trim() : '';
        const found = oneRef(ctx, ref, groups);
        if (typeof found === 'string') return a.fail(found);
        if (found) out.push(found);
        else unknown.push(ref || String(raw));
    }
    if (unknown.length) return a.fail(`${unknown.join(', ')} ${unknown.length === 1 ? 'names' : 'name'} no shape of this presentation. Refs look like "s2/7" (slide 2, shape id 7), as office_inspect view "layout" prints them.`);
    return out;
}

function matches(s: DeckShape, match: Record<string, unknown>): boolean {
    if (typeof match.role === 'string' && s.role !== match.role) return false;
    if (typeof match.name === 'string' && s.name.toLowerCase() !== match.name.toLowerCase()) return false;
    if (typeof match.placeholder === 'string') {
        const type = s.placeholder?.type;
        const wanted = match.placeholder === 'body' ? ['body', 'obj'] : match.placeholder === 'title' ? ['title', 'ctrTitle'] : [match.placeholder];
        if (!type || !wanted.includes(type)) return false;
    }
    return true;
}

function rolesOn(slides: readonly DeckSlide[]): string {
    return [...new Set(slides.flatMap((s) => s.shapes.filter(isShown).map((x) => x.role)))].join(', ') || 'none';
}

function byMatch(ctx: PptxEditContext, src: Source, a: OpArgs): Target[] | undefined {
    const slides = slidesOf(ctx, src.slides, a);
    if (!slides) return undefined;
    const match = src.match;
    if (!match || typeof match !== 'object' || Array.isArray(match) || !['role', 'name', 'placeholder'].some((k) => typeof (match as Source)[k] === 'string')) {
        return a.fail('with "slides", give "match": {role} (title, subtitle, body, picture, footer, number, decoration, background, table, chart), {name} or {placeholder}; or name shapes with "refs".');
    }
    const out: Target[] = [];
    for (const slide of slides) {
        for (const s of ctx.deck.slides[slide.number - 1]?.shapes ?? []) {
            if (!isShown(s) || !matches(s, match as Source)) continue;
            const shape = slide.shapes.find((x) => x.id === s.id);
            if (shape) out.push(shapeTarget(ctx, slide, shape));
        }
    }
    if (!out.length) {
        const deckSlides = slides.map((s) => ctx.deck.slides[s.number - 1]).filter((s): s is DeckSlide => Boolean(s));
        return a.fail(`no shape on the named slides matches ${JSON.stringify(match)}. Roles there: ${rolesOn(deckSlides)}.`);
    }
    return out;
}

function bySlideShape(ctx: PptxEditContext, src: Source, a: OpArgs): Target[] | undefined {
    const slides = slidesOf(ctx, src.slide, a);
    const slide = slides?.length === 1 ? slides[0] : undefined;
    if (!slide) return slides ? a.fail('"slide" names one slide.') : undefined;
    const key = typeof src.shape === 'number' ? String(src.shape) : typeof src.shape === 'string' ? src.shape.trim() : '';
    const found = slide.shapes.filter((s) => s.id === key);
    const named = found.length ? found : slide.shapes.filter((s) => s.name.toLowerCase() === key.toLowerCase());
    if (named.length === 1) return [shapeTarget(ctx, slide, named[0] as PptxShape)];
    if (named.length > 1) return a.fail(`slide ${slide.number} has ${named.length} shapes named "${key}"; use refs: ${named.map((s) => `"s${slide.number}/${s.id}"`).join(', ')}.`);
    return a.fail(`slide ${slide.number} has no shape "${key}". Its shapes: ${slide.shapes.slice(0, 12).map((s) => `s${slide.number}/${s.id} "${s.name}"`).join(', ') || 'none'}.`);
}

/** The shapes (and, with `groups`, groups) an operation names; undefined after a refusal. */
export function targetsOf(ctx: PptxEditContext, a: OpArgs, options: { groups?: boolean } = {}): Target[] | undefined {
    const src = targetSource(a.op);
    let out: Target[] | undefined;
    if (Array.isArray(src.refs) && src.refs.length) out = byRefs(ctx, src.refs, a, options.groups === true);
    else if (typeof src.refs === 'string') out = byRefs(ctx, [src.refs], a, options.groups === true);
    else if (src.slides !== undefined) out = byMatch(ctx, src, a);
    else if (src.slide !== undefined && src.shape !== undefined) out = bySlideShape(ctx, src, a);
    else return a.fail('name what to change: "refs" (["s2/7"]) or "slides" with "match".');
    const cap = ctx.limits.maxTargets;
    if (out && cap > 0 && out.length > cap) return a.fail(`it names ${out.length} shapes; one edit changes at most ${cap}. Narrow "slides" or "match".`);
    return out;
}

/** The shapes of a slide's tree element list (for z order): the direct children of p:spTree that are shapes. */
export function treeChildren(tree: XmlElement): XmlElement[] {
    return childElements(tree).filter((c) => c.uri === P_NS && !['nvGrpSpPr', 'grpSpPr', 'extLst'].includes(c.local));
}
