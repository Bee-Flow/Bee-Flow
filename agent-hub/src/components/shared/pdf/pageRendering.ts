import { createPageBitmapPool, type PageBitmapCache } from './pageBitmapCache';
import { createRenderQueue, type RenderQueue } from './renderQueue';
import type { PdfDocHandle } from './pdfTypes';

/**
 * Pages of one open document render one or two at a time. pdf.js paints on the main thread, so more at once
 * only shares the same CPU and makes the page in view wait; two lets a page whose images are still being
 * decoded not hold up the next one.
 */
const RENDERS_AT_ONCE = 2;
/** A page waits this long before it renders: one a fast scroll carries past is never started. */
const SETTLE_MS = 50;

/**
 * Device pixels per CSS pixel a page is drawn at. A screen sharper than 2 (many phones are 3, and browser zoom
 * raises the ratio too) gets 2: text at 2 is already sharp to the eye, and 3 paints 2.25 times the pixels.
 */
const MAX_DPR = 2;
/**
 * At most this many device pixels on one page (as pdf.js's own viewer caps a canvas): a page zoomed in far is
 * drawn a little softer instead of as a canvas of hundreds of megabytes.
 */
const MAX_PAGE_PIXELS = 16 * 1024 * 1024;

export interface PageRendering {
    cache: PageBitmapCache;
    queue: RenderQueue;
    /** Height / width of each page met so far, so a page drawn from memory still reports its shape. */
    aspects: Map<number, number>;
}

const perDocument = new WeakMap<PdfDocHandle, PageRendering>();
/** Every open document draws into one pool, under one pixel budget. */
const pool = createPageBitmapPool();

/** The drawn pages and the render queue of a document (made on first use). */
export function pageRenderingOf(doc: PdfDocHandle): PageRendering {
    let state = perDocument.get(doc);
    if (!state) {
        state = { cache: pool.scope(), queue: createRenderQueue({ concurrency: RENDERS_AT_ONCE, settleMs: SETTLE_MS }), aspects: new Map() };
        perDocument.set(doc, state);
    }
    return state;
}

/** The document closed: cancel its renders and free its drawn pages. */
export function releasePageRendering(doc: PdfDocHandle): void {
    const state = perDocument.get(doc);
    if (!state) return;
    perDocument.delete(doc);
    state.queue.clear();
    state.cache.clear();
}

/** The pixel density pages are drawn at on this screen (the cache key's part; it does not depend on the page). */
export function screenDpr(): number {
    const device = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    return Math.min(MAX_DPR, device);
}

/** The density a page `cssWidth` x `cssHeight` is actually drawn at: `dpr`, lowered so the page stays under the pixel cap. */
export function pageDpr(dpr: number, cssWidth: number, cssHeight: number): number {
    const area = cssWidth * cssHeight;
    if (!(area > 0)) return dpr;
    return Math.min(dpr, Math.sqrt(MAX_PAGE_PIXELS / area));
}
