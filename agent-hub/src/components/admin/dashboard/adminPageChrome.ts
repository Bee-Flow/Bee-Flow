// What the page frame (AdminPage) draws around every admin page besides the
// page's name: the page's tabs and the scope in the header's home slot. The
// dashboard provides it once for the page on screen, so a panel that frames
// its own sections (organisation/OrganisationHub) gets the same header without
// handing the tabs down.

import { createContext, useContext, type ReactNode } from 'react';
import type { AdminPageTab } from './adminPages';

export function isPolicyTab(tab: string | undefined) {
    return tab === 'compliance' || tab === 'security/guardrails';
}

export interface AdminPageChrome {
    /** The page's tabs this viewer gets; the frame draws them when there is more than one. */
    tabs: readonly AdminPageTab[];
    /** The id of the tab on screen. */
    activeTab: string;
    /** Goes to a tab's address. */
    onSelectTab: (id: string) => void;
    /** The header's home slot: whose data the page is about (AdminScope). */
    home?: ReactNode;
}

const AdminPageChromeContext = createContext<AdminPageChrome | null>(null);

export const AdminPageChromeProvider = AdminPageChromeContext.Provider;

/** The chrome of the page on screen, or null outside the dashboard (a test, a kit). */
export function useAdminPageChrome(): AdminPageChrome | null {
    return useContext(AdminPageChromeContext);
}
