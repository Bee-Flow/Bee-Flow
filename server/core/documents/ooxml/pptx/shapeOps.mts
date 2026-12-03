/**
 * Where shapes sit, and new shapes (pptx.edit):
 *
 *   set_geometry   a:xfrm a:off / a:ext of p:spPr (p:xfrm of a graphic frame, a:xfrm of a group's
 *                  p:grpSpPr with its child frame untouched); an a:xfrm is created first in p:spPr when
 *                  the shape inherits its box (a placeholder then gets a box of its own, which the
 *                  summary says). A picture keeps its proportions: one of w/h scales the other, both
 *                  crop it to fill the new frame (a:srcRect). A group member is refused (move the
 *                  group); a box beyond the slide is refused unless allowOutside.
 *   copy_geometry  the box of one shape given to others: "the same place on every slide"
 *   align          to the slide, to margins, or to each other (per slide)
 *   distribute     equal gaps between three or more shapes per slide
 *   add_shape      a new p:sp (or p:cxnSp for a line) with the next free id of its slide, named
 *                  "Bee Flow: …", inserted in front of the other shapes or behind them
 *
 * Boxes are given in percent of the slide by default (as office_inspect view "layout" prints them),
 * or in cm or EMU with `unit`.
 */
import { firstChild, insertAt, type XmlElement } from '../xmlSpans.mts';
import { resolveBox } from './geometry.mts';
import {
    boxToEmu, connectorXml, cropToFill, EMU_PER_CM, imageAspect, isOffSlide, prefixesAt, shapeXml, writeCrop, type EmuBox,
} from './drawingXml.mts';
import { count, nextShapeId, touched, touchedGroup, type OpHandler, type PptxEditContext } from './editContext.mts';
import { P_NS, partsBelow, shapeTree, type PptxSlide } from './model.mts';
import { ALIGN_VALUES, ANCHOR_VALUES, OpArgs } from './opArgs.mts';
import type { Crop } from './shapeProps.mts';
import { opSlides, targetSource, targetsOf, type Target } from './targets.mts';

interface Placed {
    t: Target;
    box: EmuBox;
    /** False when the box is inherited (a placeholder without one of its own). */
    own: boolean;
    picture?: { blipFill: XmlElement; crop: Crop | undefined };
}

const isPicture = (p: Placed): boolean => Boolean(p.picture);

function placedOf(ctx: PptxEditContext, t: Target): Placed | string {
    if (t.kind === 'group') {
        if (t.parent) return `${t.ref} is a group inside group s${t.slide.number}/${t.parent.id}; move the outer group.`;
        if (!t.xfrm) return `${t.ref} has no position of its own.`;
        return { t, box: { x: t.xfrm.x, y: t.xfrm.y, w: t.xfrm.w, h: t.xfrm.h }, own: true };
    }
    const { slide, shape } = t;
    if (shape.group) {
        return `${t.ref} sits in group s${slide.number}/${shape.group.id}; move the whole group (refs:["s${slide.number}/${shape.group.id}"]), or ask the person to ungroup it in PowerPoint.`;
    }
    const { layout, master } = partsBelow(ctx.model, slide);
    const box = resolveBox(shape, layout, master);
    if (!box) return `${t.ref} has no position on the slide.`;
    if (shape.el.local === 'graphicFrame' && !firstChild(shape.el, 'xfrm', P_NS)) return `${t.ref} has no position of its own; move it in PowerPoint.`;
    const blipFill = shape.kind === 'picture' ? firstChild(shape.el, 'blipFill', P_NS) : undefined;
    return { t, box: { x: box.x, y: box.y, w: box.w, h: box.h }, own: box.from === 'own', ...(blipFill ? { picture: { blipFill, crop: shape.picture?.crop } } : {}) };
}

function placedAll(ctx: PptxEditContext, targets: Target[], a: OpArgs): Placed[] | undefined {
    const out: Placed[] = [];
    for (const t of targets) {
        const p = placedOf(ctx, t);
        if (typeof p === 'string') return a.fail(p);
        out.push(p);
    }
    return out;
}

/** The patch of the transform element a box is written to. */
function xfrmPatch(ctx: PptxEditContext, p: Placed, i: number): ReturnType<PptxEditContext['plan']['ensure']> {
    const { slide } = p.t;
    const at = { part: slide.part, source: slide.doc.source };
    const el = p.t.kind === 'group' ? p.t.el : p.t.shape.el;
    const label = p.t.kind === 'group' ? `group "${p.t.name}" on slide ${slide.number}` : `shape "${p.t.shape.name}" on slide ${slide.number}`;
    if (el.local === 'graphicFrame') return ctx.plan.patch(at, firstChild(el, 'xfrm', P_NS) as XmlElement, { label });
    const propsName = el.local === 'grpSp' ? 'grpSpPr' : 'spPr';
    const props = firstChild(el, propsName, P_NS);
    const host = props ? ctx.plan.patch(at, props, { label }) : ctx.plan.ensure(at, el, `p:${propsName}`, i, { label });
    return host?.child('a:xfrm', i) ?? null;
}

interface Written { ref: string; placeholder: boolean }

/** The refs written, and a note when placeholders got a box of their own. */
function boxResult(written: readonly Written[], summary: string): { summary: string; refs: string[] } {
    const own = written.filter((w) => w.placeholder).length;
    const note = own ? ` ${own === 1 ? 'One was a placeholder; its box' : `${own} were placeholders; their boxes`} are now set on the slide.` : '';
    return { summary: `${summary}${note}`, refs: written.map((w) => w.ref) };
}

/** The changed values of a box (all of them for a box that was inherited) on its a:off / a:ext. */
function writeXfrm(ctx: PptxEditContext, p: Placed, next: EmuBox, i: number): void {
    const xfrm = xfrmPatch(ctx, p, i);
    const r = (v: number): string => String(Math.round(Math.max(0, v)));
    const pairs: Array<['a:off' | 'a:ext', string, number, number]> = [
        ['a:off', 'x', next.x, p.box.x], ['a:off', 'y', next.y, p.box.y], ['a:ext', 'cx', next.w, p.box.w], ['a:ext', 'cy', next.h, p.box.h],
    ];
    for (const [child, attr, value, was] of pairs) {
        const write = child === 'a:off' ? String(Math.round(value)) : r(value);
        if (!p.own || write !== String(Math.round(was))) xfrm?.child(child, i)?.setAttribute(attr, write, i);
    }
}

/** Write `next` as the box of a placed shape; a picture whose frame changes shape is cropped to fill it. */
function writeBox(ctx: PptxEditContext, p: Placed, next: EmuBox, i: number, keepAspect: boolean): Written {
    writeXfrm(ctx, p, next, i);
    const frameChanged = Math.abs(next.w / Math.max(1, next.h) - p.box.w / Math.max(1, p.box.h)) > 0.005;
    if (p.picture && keepAspect && frameChanged && p.t.kind === 'shape') {
        const { slide } = p.t;
        const crop = cropToFill(imageAspect(p.box, p.picture.crop), next.w / Math.max(1, next.h));
        writeCrop(ctx.plan.patch({ part: slide.part, source: slide.doc.source }, p.picture.blipFill, { label: `the picture of "${p.t.shape.name}" on slide ${slide.number}` }), crop, i);
    }
    const ref = p.t.kind === 'group' ? touchedGroup(ctx, p.t.slide, p.t.id) : touched(ctx, p.t.slide, p.t.shape.id);
    return { ref, placeholder: !p.own };
}

const pct = (v: number, of: number): string => String(Math.round((v / of) * 1000) / 10);

function boxWords(ctx: PptxEditContext, box: Partial<EmuBox>): string {
    const { cx, cy } = ctx.model.slideSize;
    return [box.x !== undefined ? `x ${pct(box.x, cx)}%` : '', box.y !== undefined ? `y ${pct(box.y, cy)}%` : '', box.w !== undefined ? `w ${pct(box.w, cx)}%` : '', box.h !== undefined ? `h ${pct(box.h, cy)}%` : ''].filter(Boolean).join(', ');
}

function outside(ctx: PptxEditContext, a: OpArgs, p: Placed, next: EmuBox): boolean {
    if (a.op.allowOutside === true || !isOffSlide(next, ctx.model.slideSize)) return false;
    a.fail(`the new box of ${p.t.ref} (${boxWords(ctx, next)}) reaches beyond the slide; pass "allowOutside": true if that is meant.`);
    return true;
}

function givenBox(a: OpArgs): Partial<EmuBox> {
    const given: Partial<EmuBox> = {};
    for (const k of ['x', 'y', 'w', 'h'] as const) {
        const v = a.number(k, k === 'w' || k === 'h' ? { min: 0.0001 } : {});
        if (v !== undefined) given[k] = v;
    }
    if (!a.error && !Object.keys(given).length) a.fail('give at least one of x, y, w, h.');
    return given;
}

/** The new box of a placed shape: the given values; one of w/h scales the other when the proportions are kept. */
function nextBox(p: Placed, emu: Partial<EmuBox>, aspect: boolean): EmuBox {
    const next: EmuBox = { ...p.box, ...emu };
    if (aspect && emu.w !== undefined && emu.h === undefined) next.h = next.w * (p.box.h / Math.max(1, p.box.w));
    if (aspect && emu.h !== undefined && emu.w === undefined) next.w = next.h * (p.box.w / Math.max(1, p.box.h));
    return next;
}

export const setGeometry: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const targets = targetsOf(ctx, a, { groups: true });
    const unit = a.unit();
    const given = givenBox(a);
    const keep = a.boolean('keepAspect');
    const placed = targets && !a.error ? placedAll(ctx, targets, a) : undefined;
    if (a.error || !placed) return { error: a.error as string };
    const emu = boxToEmu(given, unit, ctx.model.slideSize);
    const refs: Written[] = [];
    for (const p of placed) {
        const next = nextBox(p, emu, keep ?? isPicture(p));
        if (outside(ctx, a, p, next)) return { error: a.error as string };
        refs.push(writeBox(ctx, p, next, i, keep !== false));
    }
    return boxResult(refs, `Moved or resized ${count(refs)} to ${boxWords(ctx, emu)}.`);
};

function sourceBox(ctx: PptxEditContext, from: unknown, a: OpArgs): EmuBox | undefined {
    const src = typeof from === 'string' ? { refs: [from] } : from && typeof from === 'object' ? from as Record<string, unknown> : null;
    if (!src) return a.fail('"from" is needed: the ref of the shape whose box to copy, such as "s2/3".');
    const probe = new OpArgs({ ...src, op: a.name }, a.i);
    const found = targetsOf(ctx, probe, { groups: true });
    if (!found || found.length !== 1) return a.fail(probe.error ? `"from": ${probe.error.slice(probe.error.indexOf(':') + 2).split(' Signature:')[0]}` : '"from" names one shape.');
    const t = found[0] as Target;
    if (t.kind === 'group') return t.xfrm ? { x: t.xfrm.x, y: t.xfrm.y, w: t.xfrm.w, h: t.xfrm.h } : a.fail(`${t.ref} has no position of its own.`);
    const { layout, master } = partsBelow(ctx.model, t.slide);
    const box = resolveBox(t.shape, layout, master);
    return box ? { x: box.x, y: box.y, w: box.w, h: box.h } : a.fail(`${t.ref} has no position on the slide.`);
}

export const copyGeometry: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const box = sourceBox(ctx, op.from, a);
    const src = targetSource(op);
    const targets = a.error ? undefined : targetsOf(ctx, a, { groups: true });
    const keep = a.boolean('keepAspect');
    const placed = targets && !a.error ? placedAll(ctx, targets.filter((t) => t.ref !== (typeof op.from === 'string' ? op.from : '')), a) : undefined;
    if (a.error || !placed || !box) return { error: a.error as string };
    if (!src.slides && !placed.length) {
        a.fail('name the shapes that get the box, other than "from".');
        return { error: a.error as string };
    }
    const refs = placed.map((p) => writeBox(ctx, p, { ...box }, i, keep !== false));
    return boxResult(refs, `Gave ${count(refs)} the box of ${String(op.from && typeof op.from === 'object' ? JSON.stringify(op.from) : op.from)}: ${boxWords(ctx, box)}.`);
};

type Edge = 'left' | 'right' | 'top' | 'bottom' | 'hcenter' | 'vcenter';
const EDGES: readonly Edge[] = ['left', 'right', 'top', 'bottom', 'hcenter', 'vcenter'];

function alignedBox(box: EmuBox, edge: Edge, frame: EmuBox): EmuBox {
    const next = { ...box };
    if (edge === 'left') next.x = frame.x;
    if (edge === 'right') next.x = frame.x + frame.w - box.w;
    if (edge === 'hcenter') next.x = frame.x + (frame.w - box.w) / 2;
    if (edge === 'top') next.y = frame.y;
    if (edge === 'bottom') next.y = frame.y + frame.h - box.h;
    if (edge === 'vcenter') next.y = frame.y + (frame.h - box.h) / 2;
    return next;
}

function union(boxes: EmuBox[]): EmuBox {
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

function bySlide(placed: Placed[]): Placed[][] {
    const groups = new Map<number, Placed[]>();
    for (const p of placed) groups.set(p.t.slide.number, [...(groups.get(p.t.slide.number) ?? []), p]);
    return [...groups.values()];
}

export const align: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const targets = targetsOf(ctx, a, { groups: true });
    const edge = a.oneOf('edge', EDGES, { required: true });
    const to = a.oneOf('to', ['slide', 'margins', 'each-other'] as const) ?? 'slide';
    const margin = (a.number('margin', { min: 0, max: 20 }) ?? 1.27) * EMU_PER_CM;
    const placed = targets && !a.error ? placedAll(ctx, targets, a) : undefined;
    if (a.error || !placed || !edge) return { error: a.error as string };
    const { cx, cy } = ctx.model.slideSize;
    const refs: Written[] = [];
    for (const group of bySlide(placed)) {
        const frame = to === 'each-other' ? union(group.map((p) => p.box)) : to === 'margins' ? { x: margin, y: margin, w: cx - 2 * margin, h: cy - 2 * margin } : { x: 0, y: 0, w: cx, h: cy };
        for (const p of group) refs.push(writeBox(ctx, p, alignedBox(p.box, edge, frame), i, true));
    }
    return boxResult(refs, `Aligned ${count(refs)} ${edge} to ${to === 'margins' ? `margins of ${Math.round((margin / EMU_PER_CM) * 100) / 100} cm` : to === 'each-other' ? 'each other' : 'the slide'}.`);
};

export const distribute: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const targets = targetsOf(ctx, a, { groups: true });
    const direction = a.oneOf('direction', ['horizontal', 'vertical'] as const, { required: true });
    const placed = targets && !a.error ? placedAll(ctx, targets, a) : undefined;
    if (a.error || !placed || !direction) return { error: a.error as string };
    const along = direction === 'horizontal' ? (['x', 'w'] as const) : (['y', 'h'] as const);
    const refs: Written[] = [];
    for (const group of bySlide(placed)) {
        if (group.length < 3) continue;
        const sorted = [...group].sort((p, q) => p.box[along[0]] - q.box[along[0]]);
        const first = sorted[0] as Placed;
        const last = sorted[sorted.length - 1] as Placed;
        const span = last.box[along[0]] + last.box[along[1]] - first.box[along[0]];
        const gap = (span - sorted.reduce((n, p) => n + p.box[along[1]], 0)) / (sorted.length - 1);
        let at = first.box[along[0]];
        for (const p of sorted) {
            refs.push(writeBox(ctx, p, { ...p.box, [along[0]]: at }, i, true));
            at += p.box[along[1]] + gap;
        }
    }
    if (!refs.length) return a.refuse('distribute needs three or more of the named shapes on one slide.');
    return boxResult(refs, `Spread ${count(refs)} ${direction}ly with equal gaps.`);
};

/** Put a new shape's markup into a slide's shape tree: in front of every shape, or behind all of them. */
export function insertShape(ctx: PptxEditContext, slide: PptxSlide, xml: (tree: XmlElement) => string, z: 'front' | 'back'): boolean {
    const tree = shapeTree(slide.doc);
    if (!tree) return false;
    const grpSpPr = firstChild(tree, 'grpSpPr', P_NS);
    const extLst = firstChild(tree, 'extLst', P_NS);
    const offset = z === 'back' && grpSpPr ? grpSpPr.span.end : extLst ? extLst.span.start : tree.inner.end;
    ctx.plan.add(slide.part, [insertAt(offset, xml(tree))]);
    return true;
}

const KINDS = ['rect', 'roundRect', 'ellipse', 'textbox', 'line'] as const;

/** The text a new shape gets on one slide: textPerSlide[n] when given, else text. */
function textFor(a: OpArgs, slide: number): string | undefined {
    const per = a.op.textPerSlide;
    if (Array.isArray(per)) return typeof per[slide - 1] === 'string' ? per[slide - 1] as string : undefined;
    if (per && typeof per === 'object') {
        const v = (per as Record<string, unknown>)[String(slide)];
        if (typeof v === 'string') return v;
    }
    return typeof a.op.text === 'string' ? a.op.text : undefined;
}

export const addShape: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const slides = opSlides(ctx, a);
    const kind = a.oneOf('kind', KINDS, { required: true });
    const given = a.box('box', { full: true });
    const unit = a.unit();
    const fill = a.color('fill', { none: true });
    const line = a.line('line');
    const transparency = a.number('transparency', { min: 0, max: 1 });
    const color = a.color('color');
    const size = a.number('size', { min: 1, max: 400 });
    const align = a.oneOf('align', Object.keys(ALIGN_VALUES) as Array<keyof typeof ALIGN_VALUES>);
    const anchor = a.oneOf('anchor', Object.keys(ANCHOR_VALUES) as Array<keyof typeof ANCHOR_VALUES>);
    const z = a.oneOf('z', ['front', 'back'] as const) ?? 'front';
    const run = { font: a.text('font'), sizePt: size, color: color === 'none' ? undefined : color, bold: a.boolean('bold'), italic: a.boolean('italic') };
    const name = a.text('name');
    if (a.error || !slides || !kind || !given) return { error: a.error as string };
    const box = boxToEmu(given, unit, ctx.model.slideSize) as EmuBox;
    if (op.allowOutside !== true && isOffSlide(box, ctx.model.slideSize)) return a.refuse(`the box (${boxWords(ctx, box)}) reaches beyond the slide; pass "allowOutside": true if that is meant.`);
    const refs: string[] = [];
    for (const slide of slides) {
        const id = nextShapeId(ctx, slide);
        const label = `Bee Flow: ${name ?? kind} ${id}`;
        const text = textFor(a, slide.number);
        const markup = (tree: XmlElement): string => {
            const px = prefixesAt(tree);
            if (kind === 'line') return connectorXml(px, { id, name: label, box, line: line && line !== 'none' ? line : { color: { scheme: 'tx1' }, widthPt: 1.5 } });
            const filled = kind !== 'textbox';
            return shapeXml(px, {
                id, name: label, geometry: kind === 'textbox' ? 'rect' : kind, box, textBox: kind === 'textbox',
                fill: fill ?? (filled ? { scheme: 'accent1' } : undefined), ...(transparency !== undefined ? { opacity: 1 - transparency } : {}),
                line: line ?? (filled ? 'none' : undefined),
                ...(text !== undefined ? { text: { ...run, text, align: ALIGN_VALUES[align ?? (filled ? 'center' : 'left')], anchor: ANCHOR_VALUES[anchor ?? (filled ? 'middle' : 'top')] } } : {}),
            });
        };
        if (insertShape(ctx, slide, markup, z)) refs.push(touched(ctx, slide, String(id)));
    }
    return { summary: `Added a ${kind} to ${count(refs, 'slide')} at ${boxWords(ctx, box)}.`, refs };
};

