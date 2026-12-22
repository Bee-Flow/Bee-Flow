// What the admin menu and the page frame need for this viewer and address, in
// one hook: the menu's sides (adminPages, folded from the rail view model), the
// address after the aliases, and the page on screen with its tabs and heading.
// The bare address (admin/) is the overview, unless the viewer has exactly one
// page: then it opens that page. A name no tab has (a mistyped or retired
// address) is read as the bare address, so it lands on the overview and not on
// whichever tab happens to be first. Every other address resolves as
// resolveAdminTab always did.

import { useTranslation } from '@/hooks/useTranslation';
import type { OrgFactsUser } from '@/components/admin/organisation/orgSections';
import { useAdminRail } from './adminRailRows';
import type { AdminRailBlock } from './adminRailRowDef';
import { adminMenuState, foldAdminPages, menuPages, pagePath, type AdminMenuPage, type AdminMenuSide, type AdminPageTab } from './adminPages';
import { resolveAdminPath, type AdminPath } from './adminPathAliases';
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

const BARE: AdminPath = { seg1: '', seg2: '', seg3: '' };

/** The address names a tab, after the aliases; allowed or not is the resolver's question. */
function namesTab(adminPath: AdminPath): boolean {
    const { seg1 } = resolveAdminPath(adminPath);
    return ADMIN_TABS.some(tab => tab.id === seg1);
}

/**
 * The address the dashboard opens: the one given when it names a tab; else the
 * bare one, which is the overview, or the only page when there is one page.
 */
export function adminAddress(adminPath: AdminPath, pages: readonly AdminMenuPage[]): { path: AdminPath; overview: boolean } {
    if (adminPath.seg1 && namesTab(adminPath)) return { path: adminPath, overview: false };
    if (pages.length !== 1) return { path: BARE, overview: pages.length > 1 };
    const [seg1 = '', seg2 = '', seg3 = ''] = pagePath(pages[0]).split('/');
    return { path: { seg1, seg2, seg3 }, overview: false };
}

export function useAdminMenu({ user, choice, isPlatformAdmin, checkTabAccess, adminPath }: AdminMenuInput): AdminMenu {
    const { t } = useTranslation();
    const tabs = ADMIN_TABS.filter(tab => checkTabAccess(tab));
    const { sections, rows, sameOrganisation } = useAdminRail({ user, choice, tabs, isPlatformAdmin, t });
    const sides = foldAdminPages(sections, t, sameOrganisation);
    const { path, overview } = adminAddress(adminPath, menuPages(sides));
    const resolved = resolveAdminTab(path, checkTabAccess);
    if (resolved.activeTab === 'security' && (!resolved.path.seg2 || resolved.path.seg2 === 'guardrails')
        && !rows.security?.some(row => row.section === 'guardrails') && !isPlatformAdmin) {
        resolved.isTabAllowed = false;
    }
    const state = adminMenuState({ sides, sections, rows, activeTab: resolved.activeTab, section: resolved.path.seg2, t });
    return {
        sides, overview, resolved, activeRow: state.activeRow,
        page: overview ? null : state.page,
        tabs: overview ? [] : state.page?.tabs ?? [],
        side: state.side,
        heading: !resolved.isTabAllowed ? { title: t('admin.dashboard_title', 'Admin Dashboard') } : overview ? { title: t('admin_shell.overview', 'Overview') } : state.heading,
    };
}
