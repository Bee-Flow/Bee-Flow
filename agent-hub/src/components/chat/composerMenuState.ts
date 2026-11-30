// Where the composer's "+" menu sits against its button, and which of its small menus is open: the state of
// ComposerToolsMenu that is not about drawing it.
import { useLayoutEffect, useRef, useState } from 'react';
import type { ToolRow } from './ComposerToolsMenu';

export const FLYOUT_GAP = 8;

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
 * Where the menu sits against its button: above by default, below when the
 * composer is high in the window (the welcome screen centres it), with a
 * height cap so it scrolls instead of running off the viewport.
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
        setPlacement(placeMenu(root.getBoundingClientRect(), panel.scrollHeight, window.innerHeight));
    }, [open, rowCount]);
    return { rootRef, panelRef, placement };
}

/**
 * The small menu beside this one (a row of kind 'menu'): which one is open, the rows with that marked, and every row
 * with those of the small menus (a picker opened from one of them is this menu's flyout as well). Shut with the menu.
 */
export function useSubMenu(items: (boolean | ToolRow | null)[], open: boolean) {
    const [chosen, setSubId] = useState<string | null>(null);
    const subId = open ? chosen : null;
    const rows = (items.filter(Boolean) as ToolRow[]).map((r) => (r.kind === 'menu' ? { ...r, open: r.id === subId } : r));
    const flat = rows.flatMap((r) => [r, ...((r.rows ?? []) as ToolRow[])]);
    // What stands beside the menu: a handed-off picker that is open, or the small menu.
    const openPanelId = flat.find(r => r.kind === 'panel' && r.open)?.id || subId;
    return { rows, flat, openPanelId, setSubId, sub: rows.find((r) => r.kind === 'menu' && r.open) };
}

