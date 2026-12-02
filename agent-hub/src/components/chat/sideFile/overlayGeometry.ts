// Where things go on a page of the file panel, in fractions of the page: the floating "Ask for a
// change" next to what is selected, and which object the arrow keys move to.
import type { Box, HitObject } from '@/api/queries/filePreviews';

/** The smallest box around all of these (null for none). */
export function unionBox(boxes: readonly Box[]): Box | null {
    if (!boxes.length) return null;
    const left = Math.min(...boxes.map((b) => b[0]));
    const top = Math.min(...boxes.map((b) => b[1]));
    const right = Math.max(...boxes.map((b) => b[0] + b[2]));
    const bottom = Math.max(...boxes.map((b) => b[1] + b[3]));
    return [left, top, right - left, bottom - top];
}

const overlaps = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

export interface AskPlacement {
    /** Left and top of the button, fractions of the page. */
    x: number;
    y: number;
    where: 'above' | 'below' | 'top';
}

/**
 * Where "Ask for a change" goes: outside what is selected, right-aligned to it. Above it when there is
 * room, else below it, else pinned to the top edge of the page; never over a selected object.
 * `size` is the button's width and height as fractions of the page; `gap` the space to keep.
 */
export function askPlacement(selected: readonly Box[], size: { w: number; h: number }, gap = 0.01): AskPlacement | null {
    const around = unionBox(selected);
    if (!around) return null;
    const x = Math.min(Math.max(0, 1 - size.w), Math.max(0, around[0] + around[2] - size.w));
    const free = (y: number) => y >= 0 && y + size.h <= 1 && !selected.some((b) => overlaps([x, y, size.w, size.h], b));
    const above = around[1] - gap - size.h;
    if (free(above)) return { x, y: above, where: 'above' };
    const below = around[1] + around[3] + gap;
    if (free(below)) return { x, y: below, where: 'below' };
    return { x: Math.max(0, 1 - size.w - gap), y: gap, where: 'top' };
}

const reading = (a: HitObject, b: HitObject) => a.box[1] - b.box[1] || a.box[0] - b.box[0];

/**
 * The object an arrow key moves to: the next (or previous) one in reading order, top to bottom and
 * left to right, wrapping around; the first one when nothing on the page is current.
 */
export function stepObject(objects: readonly HitObject[], current: string | null, forward: boolean): HitObject | null {
    const order = objects.filter((o) => o.kind !== 'background').sort(reading);
    if (!order.length) return null;
    const at = current === null ? -1 : order.findIndex((o) => o.ref === current);
    if (at < 0) return forward ? order[0] as HitObject : order[order.length - 1] as HitObject;
    return order[(at + (forward ? 1 : order.length - 1)) % order.length] as HitObject;
}
