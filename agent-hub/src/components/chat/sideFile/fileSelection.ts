// What a person selects in the file panel beside the chat, and how it reads as chips.
//
// The pages come from a hit map the server builds from the file's own geometry
// (GET /api/file-previews?part=map): per page the objects with their boxes as fractions of the
// page, background first (z 0), the rest bottom to top. Nothing here measures the rendered PDF:
// a point or a rectangle in page fractions is all a hit needs.

import type { Box, HitMap, HitObject, HitPage } from '@/api/queries/filePreviews';

export type { Box, HitMap, HitObject, HitPage };

export interface SelectedItem {
    ref: string;
    slide: number;
    role: string;
}

export interface FileSelection {
    name: string;
    version: number;
    items: SelectedItem[];
}

/** At most this many items go with one message (the server's limit). */
const MAX_SELECTED = 20;
/** More chips than this collapse into one ("5 items on slides 2–4"). */
const CHIPS_SHOWN = 3;

const isBackground = (o: HitObject) => o.kind === 'background';

/** The hit map's page for a page of the rendered PDF. */
export function pageOf(map: HitMap | null | undefined, pdfPage: number): HitPage | null {
    return map?.pages.find((p) => p.page === pdfPage) ?? null;
}

export const itemOf = (page: HitPage, o: HitObject): SelectedItem => ({ ref: o.ref, slide: page.slide, role: isBackground(o) ? 'slide' : o.role });

const contains = (box: Box, x: number, y: number) => x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3];

/** The object under a point (fractions of the page): the topmost one, else the slide itself. */
export function objectAt(page: HitPage, x: number, y: number): HitObject | null {
    let hit: HitObject | null = null;
    for (const o of page.objects) {
        if (isBackground(o) || !contains(o.box, x, y)) continue;
        if (!hit || o.z > hit.z) hit = o;
    }
    return hit ?? page.objects.find(isBackground) ?? null;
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

type T = (key: string, fallback: string, params?: Record<string, unknown>) => string;

const ROLE_WORDS: Readonly<Record<string, [string, string]>> = Object.freeze({
    title: ['chat_file_viewer.role_title', 'Title'],
    subtitle: ['chat_file_viewer.role_subtitle', 'Subtitle'],
    body: ['chat_file_viewer.role_body', 'Text'],
    picture: ['chat_file_viewer.role_picture', 'Picture'],
    footer: ['chat_file_viewer.role_footer', 'Footer'],
    number: ['chat_file_viewer.role_number', 'Slide number'],
    decoration: ['chat_file_viewer.role_decoration', 'Shape'],
    background: ['chat_file_viewer.role_background', 'Background picture'],
    table: ['chat_file_viewer.role_table', 'Table'],
    chart: ['chat_file_viewer.role_chart', 'Chart'],
    media: ['chat_file_viewer.role_media', 'Video'],
    graphic: ['chat_file_viewer.role_graphic', 'Graphic'],
});

/** "Slide 3 · Title", or "Slide 4" for the whole slide. */
function itemLabel(item: SelectedItem, t: T): string {
    if (item.role === 'slide') return t('chat_file_viewer.chip_slide', 'Slide {slide}', { slide: item.slide });
    const [key, fallback] = ROLE_WORDS[item.role] ?? ['chat_file_viewer.role_object', 'Object'];
    return t('chat_file_viewer.chip_object', 'Slide {slide} · {what}', { slide: item.slide, what: t(key, fallback) });
}

export interface Chip {
    /** The refs this chip stands for (one, or all of them when collapsed). */
    refs: string[];
    label: string;
}

/** The chips of a selection: one per item, or one "5 items on slides 2–4" chip for more than three. */
export function selectionChips(items: readonly SelectedItem[], t: T): Chip[] {
    if (items.length <= CHIPS_SHOWN) return items.map((i) => ({ refs: [i.ref], label: itemLabel(i, t) }));
    const slides = items.map((i) => i.slide);
    const from = Math.min(...slides);
    const to = Math.max(...slides);
    const label = from === to
        ? t('chat_file_viewer.chip_many_one_slide', '{count} items on slide {slide}', { count: items.length, slide: from })
        : t('chat_file_viewer.chip_many', '{count} items on slides {from}–{to}', { count: items.length, from, to });
    return [{ refs: items.map((i) => i.ref), label }];
}

/** The slide number in a ref ("s4/7", "s4/bg"), or 0. */
function slideOfRef(ref: string): number {
    if (!ref.startsWith('s')) return 0;
    const slash = ref.indexOf('/');
    const n = Number(ref.slice(1, slash < 0 ? undefined : slash));
    return Number.isInteger(n) && n > 0 ? n : 0;
}

/** The items a stored message kept ({ items: [ref], roles: { ref: role } }), for its chips in the history. */
export function storedItems(stored: { items?: unknown; roles?: unknown } | null | undefined): SelectedItem[] {
    const refs = Array.isArray(stored?.items) ? stored.items.filter((r): r is string => typeof r === 'string') : [];
    const roles = stored?.roles && typeof stored.roles === 'object' ? stored.roles as Record<string, unknown> : {};
    return refs.map((ref) => ({ ref, slide: slideOfRef(ref), role: typeof roles[ref] === 'string' ? roles[ref] as string : (ref.endsWith('/bg') ? 'slide' : '') }));
}

/** What a turn sends: the file, the version on screen and the refs; null when nothing is selected. */
export function selectionPayload(selection: FileSelection | null | undefined): { name: string; version: number; items: string[] } | null {
    if (!selection || selection.items.length === 0) return null;
    return { name: selection.name, version: selection.version, items: selection.items.slice(0, MAX_SELECTED).map((i) => i.ref) };
}
