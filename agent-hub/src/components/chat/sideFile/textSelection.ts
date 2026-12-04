// Selecting on the pages of a Word file or a PDF in the file panel: the pages have no object ids, so
// a selection is the text the page's text layer gives (a quote, with its page) or, on a PDF, a
// dragged rectangle (an area, fractions of the page). The server maps a Word quote to the
// document's paragraphs; a PDF's quotes and areas go to the model as they are.
import type { Box } from '@/api/queries/filePreviews';
import type { SelectedItem } from './fileSelection';
import { MAX_SELECTED } from './selectionChips';

/** Quotes longer than this are cut (the server's limit). */
const MAX_QUOTE = 2000;
/** A rectangle smaller than this (each side, fraction of the page) is a click, not an area. */
const MIN_AREA_SIDE = 0.01;

const PAGE_ATTR = 'data-pdf-viewer-page';

/** The text as it reads: runs of whitespace as one space, trimmed, at most MAX_QUOTE characters. */
export function cleanQuote(text: string): string {
    return text.split(/\s+/).filter(Boolean).join(' ').slice(0, MAX_QUOTE);
}

/** A quote on a page as an item; the same text on the same page is the same item. */
export function quoteItem(page: number, quote: string, onPage: boolean, box?: Box): SelectedItem | null {
    const text = cleanQuote(quote);
    if (!text) return null;
    const item: SelectedItem = { ref: `page:${page}/quote:${text.slice(0, 48)}`, slide: page, role: 'quote', quote: text };
    if (onPage) item.onPage = true;
    if (box) item.box = box;
    return item;
}

/** A dragged rectangle on a page as an item, or null when it is too small to be meant. */
export function areaItem(page: number, area: Box): SelectedItem | null {
    if (area[2] < MIN_AREA_SIDE || area[3] < MIN_AREA_SIDE) return null;
    const rounded = area.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000) as Box;
    return { ref: `page:${page}/area:${rounded.join(',')}`, slide: page, role: 'area', area: rounded, box: rounded, onPage: true };
}

/** A new item: alone, or (Shift / Ctrl) added to what is selected, or taken out when it is there. */
export function addTextItem(items: readonly SelectedItem[], item: SelectedItem, additive: boolean): SelectedItem[] {
    if (!additive) return [item];
    if (items.some((i) => i.ref === item.ref)) return items.filter((i) => i.ref !== item.ref);
    return items.length >= MAX_SELECTED ? [...items] : [...items, item];
}

/** The page element (ViewerPage's box) an element is on, with its page number. */
function pageElementOf(node: Node | null): { el: HTMLElement; page: number } | null {
    const start = node && node.nodeType === Node.ELEMENT_NODE ? node as Element : node?.parentElement ?? null;
    const el = start?.closest(`[${PAGE_ATTR}]`) as HTMLElement | null | undefined;
    const page = Number(el?.getAttribute(PAGE_ATTR));
    return el && Number.isInteger(page) && page > 0 ? { el, page } : null;
}

/** A rectangle on screen as fractions of a page element's box (null when the page has no size). */
function boxWithin(rect: { left: number; top: number; width: number; height: number }, page: HTMLElement): Box | null {
    const r = page.getBoundingClientRect();
    if (!r.width || !r.height || (!rect.width && !rect.height)) return null;
    const x = (rect.left - r.left) / r.width;
    const y = (rect.top - r.top) / r.height;
    return [x, y, rect.width / r.width, rect.height / r.height];
}

/** What the person selected in a text layer: its text, the page it starts on, and where it is. */
export function quoteOfSelection(selection: Selection | null, onPage: boolean): SelectedItem | null {
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    const at = pageElementOf(selection.anchorNode);
    if (!at) return null;
    const anchor = selection.anchorNode?.nodeType === Node.ELEMENT_NODE ? selection.anchorNode as Element : selection.anchorNode?.parentElement;
    if (!anchor?.closest('[data-pdf-text-layer]')) return null;
    const range = selection.getRangeAt(0);
    const box = typeof range.getBoundingClientRect === 'function' ? boxWithin(range.getBoundingClientRect(), at.el) : null;
    return quoteItem(at.page, selection.toString(), onPage, box ?? undefined);
}

/** How far from a line's middle a finger still takes it (px): a line is a target of at least 32 px high. */
const LINE_REACH_PX = 16;

/**
 * The line of a page's text layer a finger at (x, y) on screen takes: the one under it, else the nearest whose middle
 * is within LINE_REACH_PX above or below and that the finger is beside (a little slack left and right). Null: none.
 */
export function lineNear(page: Element | null, x: number, y: number, reach = LINE_REACH_PX): Element | null {
    if (!page) return null;
    let near: Element | null = null;
    let best = Infinity;
    for (const span of page.querySelectorAll('[data-pdf-text-layer] span')) {
        if (!span.textContent?.trim()) continue;
        const r = span.getBoundingClientRect();
        if (x < r.left - reach / 2 || x > r.right + reach / 2) continue;
        const dy = Math.abs(y - (r.top + r.height / 2));
        if (dy > Math.max(reach, r.height / 2)) continue;
        if (dy < best) { best = dy; near = span; }
    }
    return near;
}

/** Two runs on one line: their heights overlap by more than half the smaller one. */
function sameLine(a: DOMRect, b: DOMRect): boolean {
    const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return overlap > Math.min(a.height, b.height) / 2;
}

/**
 * The runs of one phrase on a Word page's line around a clicked run: the runs beside it on that line with no more
 * than a line's height between them (a heading drawn in several runs), not the next table cell.
 */
function phraseAround(span: Element): Array<{ el: Element; rect: DOMRect }> {
    const layer = span.closest('[data-pdf-text-layer]');
    const own = span.getBoundingClientRect();
    const line = [...(layer?.querySelectorAll('span') ?? [])]
        .map((el) => ({ el, rect: el.getBoundingClientRect() }))
        .filter((r) => r.el === span || (r.el.textContent?.trim() && sameLine(r.rect, own)))
        .sort((a, b) => a.rect.left - b.rect.left);
    let from = line.findIndex((r) => r.el === span);
    let to = from;
    const rectAt = (i: number) => (line[i] as { rect: DOMRect }).rect;
    const near = (i: number) => rectAt(i + 1).left - rectAt(i).right <= Math.max(rectAt(i).height, rectAt(i + 1).height);
    while (from > 0 && near(from - 1)) from -= 1;
    while (to < line.length - 1 && near(to)) to += 1;
    return line.slice(from, to + 1);
}

/** The runs' text as one phrase: a space where the runs stand apart, none where one runs into the next. */
function phraseText(runs: ReadonlyArray<{ el: Element; rect: DOMRect }>): string {
    let text = '';
    runs.forEach((r, i) => {
        const prev = runs[i - 1];
        if (prev && r.rect.left - prev.rect.right > Math.min(prev.rect.height, r.rect.height) * 0.15) text += ' ';
        text += r.el.textContent ?? '';
    });
    return text;
}

/**
 * A click on one line of a text layer: that line, as a quote (the server finds its paragraph). On a Word page the
 * whole phrase the clicked run belongs to (a heading drawn in several runs is one quote); on a PDF the run itself.
 */
export function quoteOfLine(target: EventTarget | null, onPage: boolean): SelectedItem | null {
    const el = target instanceof Element ? target : null;
    const span = el?.closest('[data-pdf-text-layer] span');
    const at = pageElementOf(span ?? null);
    if (!span || !at || !span.textContent?.trim()) return null;
    const runs = onPage ? [{ el: span, rect: span.getBoundingClientRect() }] : phraseAround(span);
    const left = Math.min(...runs.map((r) => r.rect.left));
    const top = Math.min(...runs.map((r) => r.rect.top));
    const right = Math.max(...runs.map((r) => r.rect.right));
    const bottom = Math.max(...runs.map((r) => r.rect.bottom));
    const box = boxWithin({ left, top, width: right - left, height: bottom - top }, at.el);
    return quoteItem(at.page, phraseText(runs), onPage, box ?? undefined);
}

/** How far from a line's middle a mouse click still takes it (px). */
const CLICK_REACH_PX = 4;

/**
 * The line of a page's text layer at (x, y) on screen, as one phrase of text (a bullet drawn in several runs is one),
 * when `keep` accepts the line's box (fractions of the page). Null: no line there.
 */
export function lineTextAt(page: Element | null, x: number, y: number, keep: (box: Box) => boolean, reach = CLICK_REACH_PX): string | null {
    const span = lineNear(page, x, y, reach);
    const at = pageElementOf(span);
    if (!span || !at) return null;
    const runs = phraseAround(span);
    const left = Math.min(...runs.map((r) => r.rect.left));
    const top = Math.min(...runs.map((r) => r.rect.top));
    const right = Math.max(...runs.map((r) => r.rect.right));
    const bottom = Math.max(...runs.map((r) => r.rect.bottom));
    const box = boxWithin({ left, top, width: right - left, height: bottom - top }, at.el);
    if (!box || !keep(box)) return null;
    return cleanQuote(phraseText(runs)) || null;
}
