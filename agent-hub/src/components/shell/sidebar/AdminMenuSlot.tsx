// The three pieces of the admin menu's place in the sidebar (adminMenuSlotContext.ts says why it is a portal):
//   AdminMenuSlotProvider  the hub, around the sidebar and the main column;
//   AdminMenuSlot          the sidebar's admin panel: the empty slot, and a skeleton of rows until the menu is in it;
//                          `compact` on the rail of the shut menu, where the menu is its icons;
//   AdminMenuPortal        the dashboard: puts its menu in the slot while it is on screen.

import { useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Skeleton } from '@/ui/Skeleton';
import { AdminMenuSlotContext } from './adminMenuSlotContext';

const NOTHING = () => {};

export function AdminMenuSlotProvider({ afterSelect = NOTHING, children }: { afterSelect?: () => void; children: ReactNode }) {
    const [slot, setSlot] = useState<HTMLElement | null>(null);
    const [filled, setFilled] = useState(false);
    const [compact, setCompact] = useState(false);
    const value = useMemo(() => ({ slot, setSlot, compact, setCompact, filled, setFilled, afterSelect }), [slot, compact, filled, afterSelect]);
    return <AdminMenuSlotContext.Provider value={value}>{children}</AdminMenuSlotContext.Provider>;
}

/**
 * Where the menu goes, in the sidebar's admin panel. While the admin chunk loads, a quiet skeleton of rows stands in
 * (not an empty panel, not a spinner); the dashboard's menu replaces it as soon as it is mounted.
 */
export function AdminMenuSlot({ compact = false }: { compact?: boolean }) {
    const context = useContext(AdminMenuSlotContext);
    const setCompact = context?.setCompact;
    // Before paint, with the slot itself: the menu is never drawn in the other shape first.
    useLayoutEffect(() => { setCompact?.(compact); }, [setCompact, compact]);
    return (
        <>
            <div ref={context?.setSlot} data-testid="admin-menu-slot" className={compact ? 'flex flex-col items-center' : undefined} />
            {!compact && !context?.filled && <Skeleton variant="rows" count={6} className="pt-1" />}
        </>
    );
}

/**
 * The dashboard's menu in the sidebar's slot. `children` receives what to call after a row is chosen (the drawer
 * closes) and whether the slot is the rail's (the menu as icons). Nothing is drawn while there is no slot.
 */
export function AdminMenuPortal({ children }: { children: (afterSelect: () => void, compact: boolean) => ReactNode }) {
    const context = useContext(AdminMenuSlotContext);
    const setFilled = context?.setFilled;
    // Before paint, so the skeleton and the menu never show together.
    useLayoutEffect(() => {
        if (!setFilled) return undefined;
        setFilled(true);
        return () => setFilled(false);
    }, [setFilled]);
    if (!context?.slot) return null;
    return createPortal(children(context.afterSelect, context.compact), context.slot);
}
