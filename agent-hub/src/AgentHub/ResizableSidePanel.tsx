// A document or webpage beside the chat, in a column whose width the person sets: drag the line between the chat and
// the panel (or focus it and use the arrow keys; a double click goes back to the default). The width is remembered in
// this browser; a panel with its own `storageKey` (the file panel) keeps its own width per person.
// The chat keeps at least MIN_CHAT, the panel at least MIN_PANEL; by default the chat gets DEFAULT_CHAT.
import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import useTranslation from '../hooks/useTranslation';
import { logger } from '../utils/logger';
import scopedStorage from '../utils/scopedStorage';

const KEY = 'beeflow.chat.sidePanelWidth';
const DEFAULT_CHAT = 400;
const MIN_CHAT = 320;
const MIN_PANEL = 360;
const STEP = 32;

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

/** The width a panel can have in a row of `room` pixels: the wish, kept between the two minimums. */
export function clampPanelWidth(wish: number | null, room: number): number {
    const max = Math.max(MIN_PANEL, room - MIN_CHAT);
    const want = wish ?? room - DEFAULT_CHAT;
    return Math.round(Math.min(max, Math.max(MIN_PANEL, want)));
}

export default function ResizableSidePanel({ className, children, storageKey }: { className: string; children: ReactNode; storageKey?: string }) {
    const { t } = useTranslation();
    const boxRef = useRef<HTMLDivElement>(null);
    const wish = useRef<number | null>(stored(storageKey));

    // The width is written on the element itself: a drag redraws nothing else.
    const apply = (width: number) => {
        const box = boxRef.current;
        if (box) box.style.width = `${width}px`;
    };
    const room = () => boxRef.current?.parentElement?.getBoundingClientRect().width ?? 0;
    const fit = () => apply(clampPanelWidth(wish.current, room()));

    useLayoutEffect(() => {
        fit();
        const parent = boxRef.current?.parentElement;
        if (!parent || typeof ResizeObserver === 'undefined') return undefined;
        const watch = new ResizeObserver(() => fit());
        watch.observe(parent);
        return () => watch.disconnect();
    });

    // What is kept is the width the panel got, not the wish beyond its limits.
    const setWish = (width: number | null) => { wish.current = width == null ? null : clampPanelWidth(width, room()); fit(); remember(wish.current, storageKey); };

    const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
        e.preventDefault();
        const right = boxRef.current?.parentElement?.getBoundingClientRect().right ?? 0;
        // On the window: the pointer leaves the thin line at once, and over an iframe (a webpage) the line would lose it.
        const move = (ev: globalThis.PointerEvent) => { wish.current = right - ev.clientX; fit(); };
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
        const now = clampPanelWidth(wish.current, room());
        if (e.key === 'ArrowLeft') { e.preventDefault(); setWish(now + STEP); }
        if (e.key === 'ArrowRight') { e.preventDefault(); setWish(now - STEP); }
        if (e.key === 'Home') { e.preventDefault(); setWish(null); }
    };

    return (
        <div ref={boxRef} className={`relative flex-none ${className}`} data-testid="side-panel-column">
            {/* The line between chat and panel: wider to grab than to see. */}
            <button
                type="button"
                aria-label={t('chat_state.side_panel_resize', 'Width of the panel beside the chat')}
                title={t('chat_state.side_panel_resize_hint', 'Drag to change the width; double-click for the default')}
                data-testid="side-panel-resize"
                onPointerDown={onPointerDown}
                onKeyDown={onKeyDown}
                onDoubleClick={() => setWish(null)}
                className="absolute inset-y-0 -left-1.5 z-20 w-3 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:bg-transparent hover:after:bg-[var(--ui-focus)] focus-visible:after:bg-[var(--ui-focus)]"
            />
            {children}
        </div>
    );
}
