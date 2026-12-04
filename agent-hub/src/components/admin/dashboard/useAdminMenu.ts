// What the admin menu and the page frame need for this viewer and address, in
// one hook: the menu's sides (adminPages, folded from the rail view model), the
// address after the aliases, and the page on screen with its tabs and heading.
// The bare address (admin/) is the overview, unless the viewer has exactly one
// page: then it opens that page. Every other address resolves as resolveAdminTab
// always did.

import { useTranslation } from '@/hooks/useTranslation';
import type { OrgFactsUser } from '@/components/admin/organisation/orgSections';
import { useAdminRail } from './adminRailRows';
import type { AdminRailBlock } from './adminRailRowDef';
import { adminMenuState, foldAdminPages, menuPages, pagePath, type AdminMenuPage, type AdminMenuSide, type AdminPageTab } from './adminPages';
import type { AdminPath } from './adminPathAliases';
import { ADMIN_TABS, resolveAdminTab, type AdminTab, type ResolvedAdminTab } from './adminTabs';
import type { AdminOrgChoice } from './useAdminOrg';

interface AdminMenuInput {
    user: (OrgFactsUser & Readonly<Record<string, unknown>>) | null;
    choice: AdminOrgChoice;
    isPlatformAdmin: boolean;
    checkTabAccess: (tab: AdminTab | undefined) => boolean;
    adminPath: AdminPath;
}

export interface AdminMenu {
    /** The menu: each side's groups of pages. */
    sides: AdminMenuSide[];
    /** The bare address with more than one page: the overview is on screen. */
    overview: boolean;
    /** The address after the aliases, and whether its tab is this viewer's (adminTabs resolveAdminTab). */
    resolved: ResolvedAdminTab;
    /** The id of the tab on screen (a path under admin/). */
    activeRow: string;
    /** The page on screen; null on the overview and for a row the menu does not list. */
    page: AdminMenuPage | null;
    /** The tabs of the page on screen (none without a page). */
    tabs: readonly AdminPageTab[];
    /** The side of the page on screen. */
    side: AdminRailBlock;
    /** The page header: the page's name and the current tab's description. */
    heading: { title: string; description?: string };
}

/** The address the bare admin/ opens: the only page's, when there is one page. */
function bareAddress(adminPath: AdminPath, pages: readonly AdminMenuPage[]): { path: AdminPath; overview: boolean } {
    if (adminPath.seg1) return { path: adminPath, overview: false };
    if (pages.length !== 1) return { path: adminPath, overview: pages.length > 1 };
    const [seg1 = '', seg2 = '', seg3 = ''] = pagePath(pages[0]).split('/');
    return { path: { seg1, seg2, seg3 }, overview: false };
}

export function useAdminMenu({ user, choice, isPlatformAdmin, checkTabAccess, adminPath }: AdminMenuInput): AdminMenu {
    const { t } = useTranslation();
    const tabs = ADMIN_TABS.filter(tab => checkTabAccess(tab));
    const { sections, rows } = useAdminRail({ user, choice, tabs, isPlatformAdmin, t });
    const sides = foldAdminPages(sections, t);
    const { path, overview } = bareAddress(adminPath, menuPages(sides));
    const resolved = resolveAdminTab(path, checkTabAccess);
    const state = adminMenuState({ sides, sections, rows, activeTab: resolved.activeTab, section: resolved.path.seg2, t });
    return {
        sides, overview, resolved, activeRow: state.activeRow,
        page: overview ? null : state.page,
        tabs: overview ? [] : state.page?.tabs ?? [],
        side: state.side,
        heading: overview ? { title: t('admin_shell.overview', 'Overview') } : state.heading,
    };
}
