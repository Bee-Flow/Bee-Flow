// Zooming the pages of the file panel on a touch screen: two fingers pinch, a double tap goes to 2× and back. Only the
// pages zoom, never the app around them: the pages say `touch-action: pan-x pan-y`, so the browser scrolls them but
// leaves pinching and double-tapping to this hook. While the fingers move the pages are scaled by CSS (cheap); when they
// lift, the pages are drawn again at the new width and the point between the fingers stays where it was. A pinch never
// selects anything: the fingers' presses and releases stop here and do not reach the page below. A double tap (and, in a
// narrow panel, a mouse double click) says so (`onDoubleTap`), so the page can put back what its first tap selected.
// `zoomStep` zooms from buttons, around the middle of the view.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_PX = 28;
const TAP_MOVE_PX = 10;
/** A button press zooms by this much. */
export const ZOOM_STEP = 0.5;
/** A double click this soon after a finger touched the pages is the browser's echo of a double tap. */
const TOUCH_ECHO_MS = 800;

export const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(zoom) ? zoom : MIN_ZOOM));

/** Where to scroll after zooming from `from` to `to` so the point `at` (px in the box's view) stays put. */
export function scrollAfterZoom(scroll: number, at: number, from: number, to: number): number {
    if (from <= 0) return scroll;
    return Math.max(0, (scroll + at) * (to / from) - at);
}

/** What a double tap does: in to 2× from the page's own size, else back to it. */
export const doubleTapZoom = (zoom: number): number => (zoom > MIN_ZOOM + 0.05 ? MIN_ZOOM : 2);

interface Point { x: number; y: number }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

interface Gestures {
    /** The zoom the pages are drawn at now. */
    zoom: () => number;
    /** A pinch or double tap ended: draw at this zoom, keeping `at` (px in the box's view) where it is. */
    commit: (zoom: number, at: Point) => void;
    /** A double tap or double click zoomed. */
    doubleTapped: () => void;
    /** Whether a mouse double click zooms too (a narrow panel). */
    mouseDoubleClick: () => boolean;
}

/** Scale the content while the fingers move (CSS only); 1 takes the scale off. */
function scaleContent(root: HTMLElement, content: HTMLElement | null, ratio: number, at: Point | null): void {
    if (!content) return;
    content.style.transformOrigin = at ? `${at.x + root.scrollLeft}px ${at.y + root.scrollTop}px` : '';
    content.style.transform = ratio === 1 ? '' : `scale(${ratio})`;
}

/** The touch listeners on the pages' box; returns what removes them. */
function listenForPinch(root: HTMLElement, content: HTMLElement | null, g: Gestures): () => void {
    const touches = new Map<number, Point>();
    const downAt = new Map<number, Point>();
    const swallow = new Set<number>();
    let pinch: { start: number; at: Point; ratio: number } | null = null;
    let lastTap: { t: number; p: Point } | null = null;
    let touchedAt = -Infinity;
    const local = (e: MouseEvent): Point => {
        const r = root.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onDown = (e: PointerEvent) => {
        if (e.pointerType !== 'touch') return;
        touchedAt = e.timeStamp || Date.now();
        touches.set(e.pointerId, local(e));
        downAt.set(e.pointerId, local(e));
        if (touches.size !== 2) return;
        const [a, b] = [...touches.values()] as [Point, Point];
        pinch = { start: distance(a, b) || 1, at: middle(a, b), ratio: 1 };
        for (const id of touches.keys()) swallow.add(id);
        e.stopPropagation();
    };
    const onMove = (e: PointerEvent) => {
        if (!touches.has(e.pointerId)) return;
        touches.set(e.pointerId, local(e));
        if (!pinch || touches.size < 2) return;
        e.stopPropagation();
        e.preventDefault();
        const [a, b] = [...touches.values()] as [Point, Point];
        pinch.ratio = clampZoom(g.zoom() * (distance(a, b) / pinch.start)) / g.zoom();
        scaleContent(root, content, pinch.ratio, pinch.at);
    };
    const endPinch = (e: PointerEvent) => {
        swallow.delete(e.pointerId);
        e.stopPropagation();
        lastTap = null;
        if (!pinch || touches.size >= 2) return;
        const done = pinch;
        pinch = null;
        scaleContent(root, content, 1, null);
        g.commit(g.zoom() * done.ratio, done.at);
    };
    const onUp = (e: PointerEvent) => {
        if (!touches.has(e.pointerId)) return;
        const start = downAt.get(e.pointerId);
        const here = local(e);
        touches.delete(e.pointerId);
        downAt.delete(e.pointerId);
        if (swallow.has(e.pointerId)) return void endPinch(e);
        if (e.type !== 'pointerup' || !start || distance(start, here) > TAP_MOVE_PX) { lastTap = null; return; }
        const now = e.timeStamp || Date.now();
        if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && distance(lastTap.p, here) < DOUBLE_TAP_PX) {
            lastTap = null;
            e.stopPropagation();
            g.commit(doubleTapZoom(g.zoom()), here);
            g.doubleTapped();
            return;
        }
        lastTap = { t: now, p: here };
    };
    const onDoubleClick = (e: MouseEvent) => {
        if (!g.mouseDoubleClick() || (e.timeStamp || Date.now()) - touchedAt < TOUCH_ECHO_MS) return;
        g.commit(doubleTapZoom(g.zoom()), local(e));
        g.doubleTapped();
    };
    root.addEventListener('pointerdown', onDown, true);
    root.addEventListener('dblclick', onDoubleClick);
    root.addEventListener('pointermove', onMove, { capture: true, passive: false });
    root.addEventListener('pointerup', onUp, true);
    root.addEventListener('pointercancel', onUp, true);
    return () => {
        root.removeEventListener('pointerdown', onDown, true);
        root.removeEventListener('pointermove', onMove, true);
        root.removeEventListener('pointerup', onUp, true);
        root.removeEventListener('pointercancel', onUp, true);
        root.removeEventListener('dblclick', onDoubleClick);
        scaleContent(root, content, 1, null);
    };
}

interface ZoomOptions {
    /** A double tap or double click zoomed. */
    onDoubleTap?: () => void;
    /** A mouse double click zooms too (a narrow panel, where the zoom buttons show). */
    mouseDoubleClick?: boolean;
}

export interface PageZoom {
    /** The zoom the pages are drawn at. */
    zoom: number;
    /** Zoom in (+1) or out (-1) by ZOOM_STEP around the middle of the view. */
    zoomStep: (direction: 1 | -1) => void;
}

/**
 * `root` is the scrolling box of the pages, `content` the box inside it that is scaled while pinching; a new
 * `resetKey` (another file) starts at the page's own size again.
 */
export default function usePinchZoom(root: HTMLElement | null, content: HTMLElement | null, resetKey: unknown, options: ZoomOptions = {}): PageZoom {
    const [zoom, setZoom] = useState(MIN_ZOOM);
    const zoomRef = useRef(zoom);
    useLayoutEffect(() => { zoomRef.current = zoom; }, [zoom]);
    const pending = useRef<{ from: number; to: number; at: Point } | null>(null);
    const [seenKey, setSeenKey] = useState(resetKey);
    if (seenKey !== resetKey) { setSeenKey(resetKey); setZoom(MIN_ZOOM); }

    const commit = useCallback((to: number, at: Point) => {
        const from = zoomRef.current;
        const next = clampZoom(to);
        if (Math.abs(next - from) < 0.01) return;
        pending.current = { from, to: next, at };
        setZoom(next);
    }, []);

    // Once the pages are drawn at the new width: scroll so the point between the fingers is where it was.
    useEffect(() => {
        const p = pending.current;
        if (!p || !root) return;
        pending.current = null;
        root.scrollTo?.({ left: scrollAfterZoom(root.scrollLeft, p.at.x, p.from, p.to), top: scrollAfterZoom(root.scrollTop, p.at.y, p.from, p.to) });
    }, [zoom, root]);

    const said = useRef(options);
    useLayoutEffect(() => { said.current = options; });
    useEffect(() => (root ? listenForPinch(root, content, {
        zoom: () => zoomRef.current, commit,
        doubleTapped: () => said.current.onDoubleTap?.(),
        mouseDoubleClick: () => said.current.mouseDoubleClick === true,
    }) : undefined), [root, content, commit]);
    const zoomStep = (direction: 1 | -1) => {
        const middle = { x: (root?.clientWidth ?? 0) / 2, y: (root?.clientHeight ?? 0) / 2 };
        commit(zoomRef.current + direction * ZOOM_STEP, middle);
    };
    return { zoom, zoomStep };
}
