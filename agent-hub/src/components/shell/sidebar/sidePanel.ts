// A panel that opens beside a row of the menu (More, a place's list): where it sits, and how it closes. The panel
// hangs at the end of the document (a portal), so the focus is handed over by hand.
import { useEffect, type RefObject } from 'react';

/** Beside its row, level with it, and wholly inside the window. */
export function putBeside(panel: HTMLElement, anchor: HTMLElement) {
    const row = anchor.getBoundingClientRect();
    panel.style.left = `${Math.round(row.right + 14)}px`;
    panel.style.top = `${Math.round(Math.max(8, Math.min(row.top, window.innerHeight - panel.offsetHeight - 8)))}px`;
}

/** Closes on Escape (the focus goes back to the row), on a press beside it, and when the focus walks out of it. */
export function useDismiss(panel: RefObject<HTMLElement | null>, anchor: RefObject<HTMLElement | null>, close: () => void) {
    useEffect(() => {
        const inside = (n: EventTarget | null) => n instanceof Node && (!!panel.current?.contains(n) || !!anchor.current?.contains(n));
        const onAway = (event: Event) => { if (!inside(event.target)) close(); };
        // Ahead of everything else on the page: Escape closes the panel and nothing under it.
        const onEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            close();
            anchor.current?.focus();
        };
        document.addEventListener('mousedown', onAway);
        document.addEventListener('focusin', onAway);
        document.addEventListener('keydown', onEscape, true);
        return () => {
            document.removeEventListener('mousedown', onAway);
            document.removeEventListener('focusin', onAway);
            document.removeEventListener('keydown', onEscape, true);
        };
    }, [panel, anchor, close]);
}

/** Tab off the panel's last stop (or Shift+Tab off its first) would land on nothing: the focus goes back to the row and the panel closes. */
export function useHandBack(panel: RefObject<HTMLElement | null>, anchor: RefObject<HTMLElement | null>, close: () => void) {
    useEffect(() => {
        const element = panel.current;
        if (!element) return undefined;
        const onTab = (event: KeyboardEvent) => {
            if (event.key !== 'Tab') return;
            const stops = Array.from(element.querySelectorAll<HTMLElement>('a[href], button, input'));
            const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
            if (document.activeElement !== edge) return;
            event.preventDefault();
            close();
            anchor.current?.focus();
        };
        element.addEventListener('keydown', onTab);
        return () => element.removeEventListener('keydown', onTab);
    }, [panel, anchor, close]);
}
