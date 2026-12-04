// Right-click on a row: where the pointer is, a menu anchors there. The one helper every row menu shares, so "…" and
// right-click open the same menu (ui/Menu useRowContextMenu for item lists; the task rows and cards, whose menus
// have their own contents, take `pointer` as an anchor).
import { useCallback, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';

export interface PointerMenu {
    /** Where the pointer was, while the menu is open there. */
    at: { x: number; y: number } | null;
    /** Goes on the row. A text field inside keeps the browser's own menu. */
    onContextMenu: (e: ReactMouseEvent) => void;
    close: () => void;
    /** The zero-size anchor the menu hangs off; render it once beside the menu. */
    anchor: ReactNode;
    anchorRef: RefObject<HTMLElement | null>;
}

export function usePointerMenu(enabled = true): PointerMenu {
    const [at, setAt] = useState<{ x: number; y: number } | null>(null);
    const anchorRef = useRef<HTMLElement | null>(null);
    // The anchor stands where the pointer was (set on the element: a moving point is not a style object).
    const place = useCallback((el: HTMLSpanElement | null) => {
        anchorRef.current = el;
        if (el && at) { el.style.left = `${at.x}px`; el.style.top = `${at.y}px`; }
    }, [at]);
    const close = useCallback(() => setAt(null), []);
    const onContextMenu = (e: ReactMouseEvent) => {
        if (!enabled || (e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable="true"]'))) return;
        e.preventDefault();
        e.stopPropagation();
        setAt({ x: e.clientX, y: e.clientY });
    };
    const anchor = at ? <span ref={place} aria-hidden="true" className="pointer-events-none fixed size-0" /> : null;
    return { at, onContextMenu, close, anchor, anchorRef };
}
