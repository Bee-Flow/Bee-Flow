/**
 * Where a shape really sits on the slide. A shape's own transform wins; a
 * placeholder without one takes the box of its layout placeholder (matched by
 * idx, then by type), else of the master placeholder (matched by type). A
 * group member is mapped through every group around it (chOff/chExt scaled to
 * the group's off/ext, the group's rotation and flips applied to its centre).
 * Boxes are EMU; `fractionBox` gives them as fractions of the slide, and a
 * rotated shape also has its axis-aligned bounding box.
 */
import type { PptxGroup, PptxLayout, PptxMaster, PptxShape } from './model.mts';
import type { Xfrm } from './shapeProps.mts';

export interface Rect { x: number; y: number; w: number; h: number }

export interface ResolvedBox extends Rect {
    /** Degrees, clockwise; 0 when unrotated. */
    rot: number;
    flipH: boolean;
    flipV: boolean;
    /** Where the box comes from: the shape itself, or the layout / master placeholder it inherits. */
    from: 'own' | 'layout' | 'master';
    /** The axis-aligned box around the rotated shape (equal to the box when unrotated). */
    bbox: Rect;
}

type PlaceholderShape = PptxShape & { placeholder: { type: string; idx?: string } };

const TYPE_GROUP: Readonly<Record<string, string>> = Object.freeze({ ctrTitle: 'title', title: 'title', subTitle: 'body', obj: 'body', body: 'body' });

const groupOf = (type: string): string => TYPE_GROUP[type] ?? type;

/** The placeholder in `shapes` a slide or layout placeholder inherits from: same idx, else same type, else same kind of type. */
export function matchPlaceholder(shapes: readonly PptxShape[], ph: { type: string; idx?: string }, byIdx = true): PptxShape | undefined {
    const placeholders = shapes.filter((s): s is PlaceholderShape => Boolean(s.placeholder));
    if (byIdx && ph.idx !== undefined) {
        const same = placeholders.find((s) => s.placeholder.idx === ph.idx);
        if (same) return same;
    }
    return placeholders.find((s) => s.placeholder.type === ph.type) ?? placeholders.find((s) => groupOf(s.placeholder.type) === groupOf(ph.type));
}

/** The layout and master placeholders behind a shape (none for a shape that is no placeholder). */
export function inheritedFrom(shape: PptxShape, layout: PptxLayout | undefined, master: PptxMaster | undefined): { layout?: PptxShape; master?: PptxShape } {
    if (!shape.placeholder) return {};
    const fromLayout = layout ? matchPlaceholder(layout.shapes, shape.placeholder) : undefined;
    const key = fromLayout?.placeholder ?? shape.placeholder;
    const fromMaster = master ? matchPlaceholder(master.shapes, key, false) : undefined;
    return { ...(fromLayout ? { layout: fromLayout } : {}), ...(fromMaster ? { master: fromMaster } : {}) };
}

function rotatePoint(px: number, py: number, cx: number, cy: number, deg: number): [number, number] {
    const rad = (deg * Math.PI) / 180;
    const [dx, dy] = [px - cx, py - cy];
    return [cx + dx * Math.cos(rad) - dy * Math.sin(rad), cy + dx * Math.sin(rad) + dy * Math.cos(rad)];
}

interface Placed { x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean }

/** A box in a group's child space mapped into the space around the group. */
function throughGroup(box: Placed, group: Xfrm): Placed {
    const ch = group.ch;
    const sx = ch && ch.w > 0 ? group.w / ch.w : 1;
    const sy = ch && ch.h > 0 ? group.h / ch.h : 1;
    const out: Placed = { ...box, x: group.x + (box.x - (ch?.x ?? 0)) * sx, y: group.y + (box.y - (ch?.y ?? 0)) * sy, w: box.w * sx, h: box.h * sy };
    const [gcx, gcy] = [group.x + group.w / 2, group.y + group.h / 2];
    let [cx, cy] = [out.x + out.w / 2, out.y + out.h / 2];
    if (group.flipH) { cx = 2 * gcx - cx; out.flipH = !out.flipH; out.rot = -out.rot; }
    if (group.flipV) { cy = 2 * gcy - cy; out.flipV = !out.flipV; out.rot = -out.rot; }
    if (group.rot) {
        [cx, cy] = rotatePoint(cx, cy, gcx, gcy, group.rot);
        out.rot += group.rot;
    }
    out.x = cx - out.w / 2;
    out.y = cy - out.h / 2;
    out.rot = ((out.rot % 360) + 360) % 360;
    return out;
}

/** The axis-aligned box around a box rotated about its centre. */
export function boundingBox(box: Rect, rot: number): Rect {
    if (!rot || rot % 180 === 0) return { x: box.x, y: box.y, w: box.w, h: box.h };
    const rad = (rot * Math.PI) / 180;
    const w = Math.abs(box.w * Math.cos(rad)) + Math.abs(box.h * Math.sin(rad));
    const h = Math.abs(box.w * Math.sin(rad)) + Math.abs(box.h * Math.cos(rad));
    return { x: box.x + box.w / 2 - w / 2, y: box.y + box.h / 2 - h / 2, w, h };
}

function place(xfrm: Xfrm, group: PptxGroup | undefined): Placed {
    let box: Placed = { x: xfrm.x, y: xfrm.y, w: xfrm.w, h: xfrm.h, rot: xfrm.rot ?? 0, flipH: Boolean(xfrm.flipH), flipV: Boolean(xfrm.flipV) };
    for (let g = group; g; g = g.parent) if (g.xfrm) box = throughGroup(box, g.xfrm);
    return box;
}

function finish(placed: Placed, from: ResolvedBox['from']): ResolvedBox {
    return { ...placed, from, bbox: boundingBox(placed, placed.rot) };
}

/**
 * The box of a shape on a slide (or on a layout: pass no layout and its master).
 * Undefined when neither the shape nor anything it inherits from has one.
 */
export function resolveBox(shape: PptxShape, layout: PptxLayout | undefined, master: PptxMaster | undefined): ResolvedBox | undefined {
    if (shape.xfrm) return finish(place(shape.xfrm, shape.group), 'own');
    const from = inheritedFrom(shape, layout, master);
    if (from.layout?.xfrm) return finish(place(from.layout.xfrm, undefined), 'layout');
    if (from.master?.xfrm) return finish(place(from.master.xfrm, undefined), 'master');
    return undefined;
}

/** [x, y, w, h] as fractions of the slide. */
export function fractionBox(box: Rect, size: { cx: number; cy: number }): [number, number, number, number] {
    return [box.x / size.cx, box.y / size.cy, box.w / size.cx, box.h / size.cy];
}

/** Area of the overlap of two boxes. */
export function overlapArea(a: Rect, b: Rect): number {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
}

/** Share (0..1) of the slide a box covers. */
export function slideCoverage(box: Rect, size: { cx: number; cy: number }): number {
    return overlapArea(box, { x: 0, y: 0, w: size.cx, h: size.cy }) / (size.cx * size.cy);
}
