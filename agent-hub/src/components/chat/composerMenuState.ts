// Where the composer's "+" menu sits against its button, and which of its small menus is open: the state of
// ComposerToolsMenu that is not about drawing it.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { ToolRow } from './ComposerToolsMenu';

export const FLYOUT_GAP = 8;
/** The width of a small menu (SubMenu's w-[220px]): a picker opened from one of its rows stands to the right of it. */
export const SUB_WIDTH = 220;

export interface MenuPlacement {
    flip: boolean;
    maxHeight: number | null;
}

const VIEWPORT_MARGIN = 8;

/**
 * Pick the side of the button with room for the menu; when neither side fits
 * it, use the larger one and cap the height so the menu scrolls inside it.
 */
export function placeMenu(button: { top: number; bottom: number }, menuHeight: number, viewportHeight: number): MenuPlacement {
    const room = FLYOUT_GAP + VIEWPORT_MARGIN;
    const above = button.top - room;
    const below = viewportHeight - button.bottom - room;
    if (menuHeight <= above) return { flip: false, maxHeight: null };
    if (menuHeight <= below) return { flip: true, maxHeight: null };
    const flip = below > above;
    return { flip, maxHeight: Math.max(120, Math.floor(flip ? below : above)) };
}

/**
 * The part of the window the menu can be seen in: the window, cut by every box around the button that clips what
 * overflows it (the chat's scrolling column starts under its top bar; a menu above that edge was cut off).
 */
export function visibleBand(el: Element, viewportHeight: number): { top: number; bottom: number } {
    let top = 0;
    let bottom = viewportHeight;
    for (let box = el.parentElement; box; box = box.parentElement) {
        const style = getComputedStyle(box);
        if (style.overflowY === 'visible' && style.overflowX === 'visible') continue;
        const r = box.getBoundingClientRect();
        if (r.height <= 0) continue;
        top = Math.max(top, r.top);
        bottom = Math.min(bottom, r.bottom);
    }
    return bottom > top ? { top, bottom } : { top: 0, bottom: viewportHeight };
}

/**
 * Where the menu sits against its button: above by default, below when the
 * composer is high in the window (the welcome screen centres it), with a
 * height cap so it scrolls instead of running off what can be seen.
 */
export function useMenuPlacement(open: boolean, rowCount: number) {
    const rootRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [placement, setPlacement] = useState<MenuPlacement>({ flip: false, maxHeight: null });
    useLayoutEffect(() => {
        if (!open) return;
        const root = rootRef.current;
        const panel = panelRef.current;
        if (!root || !panel) return;
        const band = visibleBand(root, window.innerHeight);
        const button = root.getBoundingClientRect();
        setPlacement(placeMenu({ top: button.top - band.top, bottom: button.bottom - band.top }, panel.scrollHeight, band.bottom - band.top));
    }, [open, rowCount]);
    return { rootRef, panelRef, placement };
}

/**
 * The small menu beside this one (a row of kind 'menu'): which one is open, the rows with that marked, and every row
 * with those of the small menus (a picker opened from one of them is this menu's flyout as well). Shut with the menu.
 */
export function useSubMenu(items: (boolean | ToolRow | null)[], open: boolean) {
    const [chosen, setSubId] = useState<string | null>(null);
    const real = items.filter(Boolean) as ToolRow[];
    // A picker opened from outside the menu (a starter chip opening "From Meetings") brings the small menu it lives in.
    const holder = real.find((r) => r.kind === 'menu' && ((r.rows ?? []) as ToolRow[]).some((x) => x.kind === 'panel' && x.open));
    const subId = open ? (chosen ?? holder?.id ?? null) : null;
    const rows = real.map((r) => (r.kind === 'menu' ? { ...r, open: r.id === subId } : r));
    const flat = rows.flatMap((r) => [r, ...((r.rows ?? []) as ToolRow[])]);
    // What stands beside the menu: a handed-off picker that is open, or the small menu.
    const panelId = flat.find(r => r.kind === 'panel' && r.open)?.id || null;
    const sub = rows.find((r) => r.kind === 'menu' && r.open);
    // A picker opened from a row of the open small menu stands beside that menu, which stays open.
    const pickerInSub = !!panelId && !!sub && ((sub.rows ?? []) as ToolRow[]).some((r) => r.id === panelId);
    const openPanelId = (pickerInSub ? subId : panelId) || subId;
    return { rows, flat, openPanelId, panelId, pickerInSub, setSubId, sub };
}


/** The padding of a small menu: its first row then stands level with the row it opened from. */
const SUB_PADDING = 6;
const EDGE = 8;

/**
 * Moves a panel beside the menu level with its row and inside the window. The panel is the first
 * sized box in the flyout (`<div class="relative">` around an absolutely placed panel, as every picker and the small
 * menu are); `rowOf` finds the row it belongs to. Measured again whenever `key` changes.
 */
export function useFlyoutNudge(flyoutRef: RefObject<HTMLDivElement | null>, key: string | null, rowOf: () => Element | null): void {
    const rowRef = useRef(rowOf);
    useLayoutEffect(() => { rowRef.current = rowOf; });
    // Written on the element itself: a measurement that set state would draw the panel twice per opening.
    useLayoutEffect(() => {
        const box = flyoutRef.current;
        if (!box) return;
        box.style.transform = '';
        const panel = key ? box.querySelector(':scope > div > div') : null;
        if (!panel) return;
        const r = panel.getBoundingClientRect();
        let x = 0;
        if (r.right > window.innerWidth - EDGE) x = (window.innerWidth - EDGE) - r.right;
        if (r.left + x < EDGE) x = EDGE - r.left;
        // Level with its row (a panel at the foot of the menu, far from the row under the pointer, read as a
        // different menu); then inside the window, pinned to the top when taller than the room (every panel scrolls).
        const row = rowRef.current();
        let y = row ? Math.round(row.getBoundingClientRect().top - SUB_PADDING - r.top) : 0;
        if (r.bottom + y > window.innerHeight - EDGE) y = (window.innerHeight - EDGE) - r.bottom;
        if (r.top + y < EDGE) y = EDGE - r.top;
        box.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    }, [key, flyoutRef]);
}

/** The row of the menu a panel beside it belongs to: its own row, or the row of the small menu that holds it. */
export function ownerRow(menu: HTMLElement | null, rows: readonly ToolRow[], openId: string | null | undefined): Element | null {
    if (!menu || !openId) return null;
    const owner = rows.find((r) => ((r.rows ?? []) as ToolRow[]).some((child) => child.id === openId)) ?? rows.find((r) => r.id === openId);
    return owner ? menu.querySelector(`[data-testid="composer-tool-${owner.id}"]`) : null;
}
