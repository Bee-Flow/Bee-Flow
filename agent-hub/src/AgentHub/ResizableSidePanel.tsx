// A document or webpage beside the chat, in a column whose width the person sets: drag the line between the chat and
// the panel (or focus it and use the arrow keys; a double click goes back to the default). The width is remembered in
// this browser; a panel with its own `storageKey` (the file panel) keeps its own width per person.
// The chat keeps at least MIN_CHAT, the panel at least MIN_PANEL; by default the chat gets DEFAULT_CHAT.
// A panel that may lie over the chat (`layer`, the file panel) keeps the chat at MIN_CHAT_BESIDE instead; when the row
// has no room for both, the panel covers the chat above its composer (the chat's own box stays below it, so asking
// about what is selected still works) and says so to what it holds (PanelLayoutContext). On the chat home the box is
// in the middle of the chat, under the layer: the context says the layer covers it, so asking goes back to the chat.
// Tab from the last control of such a panel goes on to the chat's message box (the box comes before the panel in the
// page, so Tab would otherwise leave the page there).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { PanelLayoutContext } from '../components/chat/sideFile/panelLayout';
import useTranslation from '../hooks/useTranslation';
import { logger } from '../utils/logger';
import scopedStorage from '../utils/scopedStorage';

const KEY = 'beeflow.chat.sidePanelWidth';
const DEFAULT_CHAT = 400;
const MIN_CHAT = 320;
const MIN_PANEL = 360;
/** The narrowest chat column beside a panel that may lie over it instead: text in it stays readable. */
export const MIN_CHAT_BESIDE = 480;
const STEP = 32;
/** What marks the chat's composer in the row: a layer ends above it. */
const COMPOSER = '[data-chat-composer]';

function stored(own?: string): number | null {
    try {
        const n = Number(own ? scopedStorage.getItem(own) : window.localStorage.getItem(KEY));
        return Number.isFinite(n) && n > 0 ? n : null;
    } catch { return null; }
}

function remember(width: number | null, own?: string): void {
    try {
        if (own) {
            if (width == null) scopedStorage.removeItem(own);
            else scopedStorage.setItem(own, String(Math.round(width)));
        } else if (width == null) window.localStorage.removeItem(KEY);
        else window.localStorage.setItem(KEY, String(Math.round(width)));
    } catch (err) { logger.debug('side panel width: not remembered', err); }
}

const TABBABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), iframe, [tabindex]:not([tabindex="-1"])';

/** The controls Tab stops at inside `root`, in order (left out: what is hidden, and what roves with the arrow keys). */
function tabStops(root: HTMLElement): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter((el) => !el.closest('[hidden], [inert], [aria-hidden="true"]') && el.tabIndex >= 0);
}

/** Tab on the last control of the panel: on to the chat's message box beside or under it. */
function useTabToComposer(boxRef: { current: HTMLDivElement | null }, on: boolean): void {
    useEffect(() => {
        const box = boxRef.current;
        if (!on || !box) return undefined;
        const onKey = (e: globalThis.KeyboardEvent) => {
            if (e.key !== 'Tab' || e.shiftKey || e.defaultPrevented) return;
            const stops = tabStops(box);
            if (stops[stops.length - 1] !== e.target) return;
            const message = box.parentElement?.querySelector<HTMLTextAreaElement>(`${COMPOSER} textarea:not(:disabled)`);
            if (!message) return;
            e.preventDefault();
            message.focus();
        };
        box.addEventListener('keydown', onKey);
        return () => box.removeEventListener('keydown', onKey);
    }, [boxRef, on]);
}

/** The width a panel can have in a row of `room` pixels: the wish, kept between the two minimums. */
export function clampPanelWidth(wish: number | null, room: number, minChat = MIN_CHAT): number {
    const max = Math.max(MIN_PANEL, room - minChat);
    const want = wish ?? room - DEFAULT_CHAT;
    return Math.round(Math.min(max, Math.max(MIN_PANEL, want)));
}

/**
 * How a panel sits in a row of `room` pixels: beside the chat at its width, or (`mayLayer`, and no room for the panel
 * and a readable chat) as a layer over the chat. A row of 0 px is one nothing has laid out yet: beside.
 */
export function fitPanel(wish: number | null, room: number, mayLayer: boolean): { layer: boolean; width: number } {
    if (!mayLayer) return { layer: false, width: clampPanelWidth(wish, room) };
    if (room > 0 && room - MIN_PANEL < MIN_CHAT_BESIDE) return { layer: true, width: room };
    return { layer: false, width: clampPanelWidth(wish, room, MIN_CHAT_BESIDE) };
}

interface ResizableSidePanelProps {
    className: string;
    children: ReactNode;
    storageKey?: string;
    /** Lie over the chat when beside it would leave the chat narrower than MIN_CHAT_BESIDE. */
    layer?: boolean;
    /** Which edge of the row the panel sits at; the line to drag is on its inner edge. Default: the right. */
    side?: 'left' | 'right';
}

const LAYERED = { layer: true };
const COVERING = { layer: true, coversComposer: true };
const BESIDE = { layer: false };
const LAYER_CLASS = 'absolute inset-x-0 top-0 z-30 flex min-w-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-[var(--ui-shadow-float)]';

export default function ResizableSidePanel({ className, children, storageKey, layer: mayLayer = false, side = 'right' }: ResizableSidePanelProps) {
    const onLeft = side === 'left';
    const { t } = useTranslation();
    const boxRef = useRef<HTMLDivElement>(null);
    const wish = useRef<number | null>(stored(storageKey));
    const [layer, setLayer] = useState(false);
    const [covers, setCovers] = useState(false);
    const minChat = mayLayer ? MIN_CHAT_BESIDE : MIN_CHAT;
    useTabToComposer(boxRef, mayLayer);

    // The width (and a layer's foot) is written on the element itself: a drag redraws nothing else.
    const apply = (at: { layer: boolean; width: number }) => {
        const box = boxRef.current;
        if (!box) return;
        const composer = at.layer ? box.parentElement?.querySelector<HTMLElement>(COMPOSER) : null;
        box.style.width = at.layer ? '' : `${at.width}px`;
        box.style.bottom = at.layer ? `${composer?.offsetHeight ?? 0}px` : '';
        if (at.layer !== layer) setLayer(at.layer);
        const covering = at.layer && !composer;
        if (covering !== covers) setCovers(covering);
    };
    const room = () => boxRef.current?.parentElement?.getBoundingClientRect().width ?? 0;
    const fit = () => apply(fitPanel(wish.current, room(), mayLayer));

    useLayoutEffect(() => {
        fit();
        const parent = boxRef.current?.parentElement;
        if (!parent || typeof ResizeObserver === 'undefined') return undefined;
        const watch = new ResizeObserver(() => fit());
        watch.observe(parent);
        const composer = mayLayer ? parent.querySelector(COMPOSER) : null;
        if (composer) watch.observe(composer);
        return () => watch.disconnect();
    });

    // What is kept is the width the panel got, not the wish beyond its limits.
    const setWish = (width: number | null) => { wish.current = width == null ? null : clampPanelWidth(width, room(), minChat); fit(); remember(wish.current, storageKey); };

    const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
        e.preventDefault();
        const edge = boxRef.current?.parentElement?.getBoundingClientRect();
        const [right, left] = [edge?.right ?? 0, edge?.left ?? 0];
        // On the window: the pointer leaves the thin line at once, and over an iframe (a webpage) the line would lose it.
        const move = (ev: globalThis.PointerEvent) => { wish.current = onLeft ? ev.clientX - left : right - ev.clientX; fit(); };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            document.body.classList.remove('select-none', 'cursor-col-resize');
            setWish(wish.current);
        };
        document.body.classList.add('select-none', 'cursor-col-resize');
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
        const now = clampPanelWidth(wish.current, room(), minChat);
        const [wider, narrower] = onLeft ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
        if (e.key === wider) { e.preventDefault(); setWish(now + STEP); }
        if (e.key === narrower) { e.preventDefault(); setWish(now - STEP); }
        if (e.key === 'Home') { e.preventDefault(); setWish(null); }
    };

    return (
        <div ref={boxRef} className={layer ? LAYER_CLASS : `relative flex-none ${className}`} data-testid="side-panel-column" data-layer={layer || undefined}>
            {/* The line between chat and panel: wider to grab than to see. A layer has no width to set. */}
            {!layer && <button
                type="button"
                aria-label={t('chat_state.side_panel_resize', 'Width of the panel beside the chat')}
                title={t('chat_state.side_panel_resize_hint', 'Drag to change the width; double-click for the default')}
                data-testid="side-panel-resize"
                onPointerDown={onPointerDown}
                onKeyDown={onKeyDown}
                onDoubleClick={() => setWish(null)}
                className={`absolute inset-y-0 ${onLeft ? '-right-1.5' : '-left-1.5'} z-20 w-3 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:bg-transparent hover:after:bg-[var(--ui-focus)] focus-visible:after:bg-[var(--ui-focus)]`}
            />}
            <PanelLayoutContext.Provider value={layer ? (covers ? COVERING : LAYERED) : BESIDE}>{children}</PanelLayoutContext.Provider>
        </div>
    );
}
