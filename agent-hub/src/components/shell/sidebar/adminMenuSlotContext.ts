// The admin menu's place in the sidebar (admin redesign, contract 2.1). The sidebar's admin panel draws the frame
// (header, Search, the account) around an empty slot; the dashboard fills the slot through a portal
// (AdminMenuSlot.tsx). The dashboard keeps the menu's view model, the gates and the organisation choice in its own
// lazy chunk, so nothing of the admin registry's hooks enters the hub's main chunk. The hub provides this context
// around both the sidebar and the main column.

import { createContext } from 'react';

export interface AdminMenuSlotValue {
    /** The element the menu goes into: set while the sidebar's admin panel is open, null otherwise. */
    slot: HTMLElement | null;
    setSlot: (element: HTMLElement | null) => void;
    /** The dashboard is on screen and puts its menu in the slot: no skeleton then. */
    filled: boolean;
    setFilled: (filled: boolean) => void;
    /** After a row is chosen: the sidebar closes where it is a drawer, as it does after a Studio row. */
    afterSelect: () => void;
}

export const AdminMenuSlotContext = createContext<AdminMenuSlotValue | null>(null);
