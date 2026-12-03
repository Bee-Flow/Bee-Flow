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
    where: 'above' | 'below' | 'right' | 'left' | 'top';
}

/**
 * Where "Ask about this" goes: outside what is selected, right-aligned to it. Above it when there is
 * room, else below it, else pinned to the top edge of the page; never over a selected object.
 * `size` is the button's width and height as fractions of the page; `gap` the space to keep. `avoid`: what else on
 * the page it should not cover (the lines of text): above, below, right of or left of the selection where it covers
 * none of it, else as without it.
 */
export function askPlacement(selected: readonly Box[], size: { w: number; h: number }, gap = 0.01, avoid: readonly Box[] = []): AskPlacement | null {
    const around = unionBox(selected);
    if (!around) return null;
    const x = Math.min(Math.max(0, 1 - size.w), Math.max(0, around[0] + around[2] - size.w));
    const onPage = (b: Box) => b[0] >= 0 && b[1] >= 0 && b[0] + b[2] <= 1 && b[1] + b[3] <= 1;
    const clear = (b: Box, others: readonly Box[]) => onPage(b) && !others.some((o) => overlaps(b, o));
    const above = around[1] - gap - size.h;
    const below = around[1] + around[3] + gap;
    if (avoid.length) {
        const middle = Math.min(Math.max(0, 1 - size.h), Math.max(0, around[1] + (around[3] - size.h) / 2));
        const tries: Array<[AskPlacement['where'], number, number]> = [
            ['above', x, above], ['below', x, below], ['right', around[0] + around[2] + gap, middle], ['left', around[0] - gap - size.w, middle],
        ];
        const others = [...selected, ...avoid];
        for (const [where, bx, by] of tries) if (clear([bx, by, size.w, size.h], others)) return { x: bx, y: by, where };
    }
    if (clear([x, above, size.w, size.h], selected)) return { x, y: above, where: 'above' };
    if (clear([x, below, size.w, size.h], selected)) return { x, y: below, where: 'below' };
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
