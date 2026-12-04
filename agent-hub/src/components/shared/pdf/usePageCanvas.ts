import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import { isRenderCancelled } from './pdfEngine';
import { canvasBitmap, type PageBitmap, type PageBitmapKey } from './pageBitmapCache';
import { pageDpr, pageRenderingOf, screenDpr, type PageRendering } from './pageRendering';
import type { PdfDocHandle, PdfPageHandle, RenderJob } from './pdfTypes';
import type { RenderTicket } from './renderQueue';

interface PageCanvasArgs {
    doc: PdfDocHandle;
    pageNumber: number;
    /** The settled CSS width the page is drawn at. */
    width: number;
    rotation: number;
    /** The canvas exists (the page is near the view). */
    near: boolean;
    inView: boolean;
    onAspect: (pageNumber: number, aspect: number) => void;
    onError: (message: string) => void;
}

/** Copy a drawn page onto the canvas in one call; its CSS size (the page box) scales it when the widths differ. */
function paint(target: HTMLCanvasElement | null, bitmap: PageBitmap): void {
    if (!target) return;
    target.width = bitmap.width;
    target.height = bitmap.height;
    target.getContext('2d')?.drawImage(bitmap.source, 0, 0);
}

/** Height / width of the page once turned `rotation` degrees more. */
const turnedAspect = (page: PdfPageHandle, rotation: number) => (rotation % 180 === 0 ? page.height / page.width : page.width / page.height);

/** Render a page into a detached buffer; once done it is kept in the document's cache and handed to `done`. */
function renderToCache(page: PdfPageHandle, key: PageBitmapKey, state: PageRendering, done: (bitmap: PageBitmap) => void, fail: (err: unknown) => void): RenderJob {
    const buffer = document.createElement('canvas');
    const dpr = pageDpr(key.dpr, key.cssWidth, key.cssWidth * turnedAspect(page, key.rotation));
    const job = page.render(buffer, { cssWidth: key.cssWidth, dpr, rotation: key.rotation });
    job.promise.then(() => {
        const bitmap = canvasBitmap(buffer);
        state.cache.put(key, bitmap);
        done(bitmap);
    }, fail);
    return job;
}

/**
 * The canvas of one page. A page drawn before (same width, turn and density) is copied from the document's
 * cache before the browser paints, so scrolling back never shows it empty nor renders it again. Otherwise the
 * page waits its turn in the document's render queue (in view first); until it is drawn, a canvas that shows
 * nothing yet (or the page at another turn) gets the page at another width, scaled.
 */
export function usePageCanvas({ doc, pageNumber, width, rotation, near, inView, onAspect, onError }: PageCanvasArgs) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    // The canvas element that already shows this page, and at which turn: at the same turn it keeps that drawing
    // (scaled) until the new one is ready.
    const painted = useRef<{ canvas: HTMLCanvasElement | null; rotation: number } | null>(null);
    const ticket = useRef<RenderTicket | null>(null);
    const reportAspect = useEffectEvent(onAspect);
    const reportError = useEffectEvent(onError);
    const isInView = useEffectEvent(() => inView);

    useLayoutEffect(() => {
        if (!near || width < 1) return undefined;
        const state = pageRenderingOf(doc);
        const key: PageBitmapKey = { page: pageNumber, cssWidth: width, rotation, dpr: screenDpr() };
        const show = (bitmap: PageBitmap) => { paint(canvasRef.current, bitmap); painted.current = { canvas: canvasRef.current, rotation }; };
        const aspect = state.aspects.get(pageNumber);
        if (aspect !== undefined) reportAspect(pageNumber, aspect);
        const hit = state.cache.get(key);
        if (hit) { show(hit); return undefined; }
        const shows = painted.current?.canvas === canvasRef.current && painted.current?.rotation === rotation;
        const standIn = shows ? null : state.cache.closest(pageNumber, rotation);
        if (standIn) show(standIn);
        let alive = true;
        const fail = (err: unknown) => { if (alive && !isRenderCancelled(err)) reportError(err instanceof Error ? err.message : 'render'); };
        (async () => {
            try {
                const page = await doc.getPage(pageNumber);
                if (!alive) return;
                state.aspects.set(pageNumber, page.height / page.width);
                reportAspect(pageNumber, page.height / page.width);
                ticket.current = state.queue.schedule(() => renderToCache(page, key, state, (b) => { if (alive) show(b); }, fail), isInView());
            } catch (err) {
                fail(err);
            }
        })();
        return () => { alive = false; ticket.current?.cancel(); ticket.current = null; };
    }, [doc, pageNumber, width, rotation, near]);

    useEffect(() => { ticket.current?.setUrgent(inView); }, [inView]);

    return canvasRef;
}
