// What a person selects in the file panel beside the chat, and how it reads as chips.
//
// The pages come from a hit map the server builds from the file's own geometry
// (GET /api/file-previews?part=map): per page the objects with their boxes as fractions of the
// page, background first (z 0), the rest bottom to top. Nothing here measures the rendered PDF:
// a point or a rectangle in page fractions is all a hit needs.

import type { Box, HitMap, HitObject, HitPage } from '@/api/queries/filePreviews';
import { MAX_SELECTED } from './selectionChips';

export type { Box, HitMap, HitObject, HitPage };

/**
 * One selected thing. `ref` names it: a shape ("s3/2") or slide ("s4/bg"), cells ("Sheet1!B2:D9"), a
 * paragraph ("p:<id>"), or text and areas on a page ("page:2/quote:1", "page:1/area:2"). `slide` is
 * the slide or page it is on (0: none). A Word or PDF selection carries what the server needs to
 * read it: the selected text (`quote`) or the dragged rectangle (`area`, fractions of the page).
 */
export interface SelectedItem {
    ref: string;
    slide: number;
    role: string;
    quote?: string;
    area?: Box;
    /** Where on the page the item is drawn (fractions of the page): its outline and "Ask about this". */
    box?: Box;
    /** A PDF: its chips name the page. */
    onPage?: boolean;
}

export interface FileSelection {
    name: string;
    version: number;
    items: SelectedItem[];
    /** Pages of the preview it was made on (a Word quote that occurs more than once is placed by it). */
    pageCount?: number;
}


const isBackground = (o: HitObject) => o.kind === 'background';

/** The hit map's page for a page of the rendered PDF. */
export function pageOf(map: HitMap | null | undefined, pdfPage: number): HitPage | null {
    return map?.pages.find((p) => p.page === pdfPage) ?? null;
}

export const itemOf = (page: HitPage, o: HitObject): SelectedItem => ({ ref: o.ref, slide: page.slide, role: isBackground(o) ? 'slide' : o.role });

const contains = (box: Box, x: number, y: number) => x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3];

const areaOf = (box: Box): number => box[2] * box[3];

/** Which of two objects under the pointer wins: the topmost, and of equal height the smaller one. */
const above = (a: HitObject, b: HitObject) => a.z > b.z || (a.z === b.z && areaOf(a.box) < areaOf(b.box));

/** The object under a point (fractions of the page): the topmost (then smallest) one, else the slide itself. */
export function objectAt(page: HitPage, x: number, y: number): HitObject | null {
    let hit: HitObject | null = null;
    for (const o of page.objects) {
        if (isBackground(o) || !contains(o.box, x, y)) continue;
        if (!hit || above(o, hit)) hit = o;
    }
    return hit ?? page.objects.find(isBackground) ?? null;
}

/** A finger's reach: every object counts as at least this tall and wide (px) around its middle. */
export const TOUCH_TARGET_PX = 32;

/**
 * The object under a finger: as under a pointer, but a small object (a line of text, a thin rule) counts as at least
 * TOUCH_TARGET_PX high and wide, so a tap beside it still takes it (`min` is that size as fractions of the page). Of
 * the objects a tap reaches this way the nearest middle wins; the outlines keep their real size.
 */
export function objectAtTouch(page: HitPage, x: number, y: number, min: { w: number; h: number }): HitObject | null {
    const hit = objectAt(page, x, y);
    if (hit && !isBackground(hit)) return hit;
    let near: HitObject | null = null;
    let best = Infinity;
    for (const o of page.objects) {
        if (isBackground(o)) continue;
        const [bx, by, bw, bh] = o.box;
        const cx = bx + bw / 2;
        const cy = by + bh / 2;
        const dx = Math.abs(x - cx);
        const dy = Math.abs(y - cy);
        if (dx > Math.max(bw, min.w) / 2 || dy > Math.max(bh, min.h) / 2) continue;
        const d = Math.hypot(dx, dy);
        if (d < best) { best = d; near = o; }
    }
    return near ?? hit;
}

/** Objects in the order their outlines are drawn: bottom first, so a small one on top is never cut by a larger one's outline. */
export function drawOrder(objects: readonly HitObject[]): HitObject[] {
    return [...objects].sort((a, b) => a.z - b.z || areaOf(b.box) - areaOf(a.box));
}

/** A click: the item alone, or (with Shift / Ctrl) added to or taken out of what is selected. */
export function clickSelect(items: readonly SelectedItem[], item: SelectedItem, additive: boolean): SelectedItem[] {
    if (!additive) return [item];
    if (items.some((i) => i.ref === item.ref)) return items.filter((i) => i.ref !== item.ref);
    return items.length >= MAX_SELECTED ? [...items] : [...items, item];
}

/** The objects wholly inside a rectangle (fractions of the page); the slide itself never. */
export function objectsInRect(page: HitPage, rect: Box): SelectedItem[] {
    const [x, y, w, h] = rect;
    return page.objects
        .filter((o) => !isBackground(o) && o.box[0] >= x && o.box[1] >= y && o.box[0] + o.box[2] <= x + w && o.box[1] + o.box[3] <= y + h)
        .map((o) => itemOf(page, o));
}

/** A dragged rectangle: what is inside it, or that added to what was selected (Shift / Ctrl). */
export function rectSelect(items: readonly SelectedItem[], found: readonly SelectedItem[], additive: boolean): SelectedItem[] {
    const base = additive ? [...items] : [];
    for (const f of found) if (!base.some((i) => i.ref === f.ref)) base.push(f);
    return base.slice(0, MAX_SELECTED);
}

/** The rectangle between two points, as [x, y, w, h]. */
export function rectBetween(a: { x: number; y: number }, b: { x: number; y: number }): Box {
    return [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
}

