// The keyboard in the composer's "+" menu, as in the app's other menus (AnchoredMenu): opened from the keyboard (Enter,
// Space, ArrowDown or ArrowUp on the "+") the focus goes to the first row; ArrowDown and ArrowUp move through the rows
// (round), Home and End jump to the ends, ArrowRight opens what a row opens beside the menu, Escape and Tab close the
// menu. A menu opened with the mouse keeps the focus on the "+": ArrowDown or ArrowUp there goes into its first or
// last row. When it closes while the focus was in it, the focus goes back to the "+".
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

const ROWS = '[role^="menuitem"]:not(:disabled)';

const rowsOf = (panel: HTMLElement | null): HTMLElement[] => (panel ? Array.from(panel.querySelectorAll<HTMLElement>(ROWS)) : []);

/** Where a menu key moves the focus among `length` rows from `at`; null for any other key. */
export function nextRow(key: string, at: number, length: number): number | null {
    if (!length) return null;
    if (key === 'ArrowDown') return at < 0 ? 0 : (at + 1) % length;
    if (key === 'ArrowUp') return at < 0 ? length - 1 : (at - 1 + length) % length;
    if (key === 'Home') return 0;
    if (key === 'End') return length - 1;
    return null;
}

interface MenuKeysInput {
    open: boolean;
    setOpen: (open: boolean) => void;
    panelRef: RefObject<HTMLDivElement | null>;
    /** The "+" (or the labelled trigger). */
    trigger: () => HTMLElement | null;
    /** Changes when the rows change order (the menu flipped below the "+"): the first row is focused again. */
    order?: unknown;
}

export default function useComposerMenuKeys({ open, setOpen, panelRef, trigger, order }: MenuKeysInput) {
    const triggerOf = useRef(trigger);
    useLayoutEffect(() => { triggerOf.current = trigger; });
    const fromKeys = useRef(false);
    const wasOpen = useRef(false);

    // Kept until a key is pressed in the menu: placing the menu can turn its rows round right after it opened.
    useLayoutEffect(() => {
        if (open && fromKeys.current) rowsOf(panelRef.current)[0]?.focus();
    }, [open, panelRef, order]);

    useEffect(() => {
        if (open) { wasOpen.current = true; return; }
        fromKeys.current = false;
        if (!wasOpen.current) return;
        wasOpen.current = false;
        const active = document.activeElement;
        if (!active || active === document.body || !active.isConnected) triggerOf.current()?.focus();
    }, [open]);

    const close = () => { setOpen(false); trigger()?.focus(); };

    return {
        /** The "+" was pressed; `detail` 0 is a press from the keyboard (Enter or Space). */
        pressed: (detail: number | undefined) => { fromKeys.current = detail === 0; },
        onTriggerKeyDown: (e: KeyboardEvent<HTMLElement>) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            if (open) {
                const rows = rowsOf(panelRef.current);
                rows[e.key === 'ArrowDown' ? 0 : rows.length - 1]?.focus();
                return;
            }
            fromKeys.current = true;
            setOpen(true);
        },
        onPanelKeyDown: (e: KeyboardEvent<HTMLElement>) => {
            fromKeys.current = false;
            if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(); return; }
            const rows = rowsOf(panelRef.current);
            const at = rows.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'ArrowRight' && at >= 0 && rows[at]?.getAttribute('aria-haspopup')) { e.preventDefault(); rows[at]?.click(); return; }
            const next = nextRow(e.key, at, rows.length);
            if (next === null) return;
            e.preventDefault();
            rows[next]?.focus();
        },
    };
}
