import React, { useState } from 'react';
import { useTranslation } from '../hooks/useTranslation';
import ProductWebsitePanel from '../components/admin/product-website/ProductWebsitePanel';
import AdminAccessDenied from '../components/admin/dashboard/AdminAccessDenied';
import AdminTabContent from '../components/admin/dashboard/AdminTabContent';
import { ADMIN_TABS, fixedOrgViewOf, shownAdminScope } from '../components/admin/dashboard/adminTabs';
import type { AdminScope as AdminScopeKind, AdminTab } from '../components/admin/dashboard/adminTabs';
import AdminInterimChrome from '@/components/admin/dashboard/AdminInterimChrome';
import AdminMenu from '@/components/admin/dashboard/AdminMenu';
import AdminOverview from '@/components/admin/dashboard/AdminOverview';
import AdminScope from '@/components/admin/dashboard/AdminScope';
import { AdminPageChromeProvider } from '@/components/admin/dashboard/adminPageChrome';
import { scopeBarView, type ScopeBarView } from '@/components/admin/dashboard/scopeBarView';
import { AdminOrgProvider, useAdminOrg, type AdminOrgChoice } from '@/components/admin/dashboard/useAdminOrg';
import { useAdminMenu } from '@/components/admin/dashboard/useAdminMenu';
import { AdminScopeOverrideProvider } from '../components/admin/dashboard/useAdminScopeOverride';
import Spinner from '@/components/shared/Spinner';
import type { AdminCurrentUser } from '../components/admin/org/userManagement/types';
import { useAdminTabAccess } from '@/components/admin/dashboard/useAdminTabAccess';
import { homeOrgIdOf } from '@/utils/adminAccess';


interface AdminDashboardProps {
    user: AdminCurrentUser | null;
    onBack: React.MouseEventHandler<HTMLButtonElement>;
    adminPath?: { seg1?: string; seg2?: string; seg3?: string };
    onNavigate: (path: string, opts?: { replace?: boolean }) => void;
}

/**
 * The global admin dashboard: the admin menu (AdminMenu: the pages of the
 * organisation and, for a platform admin, of the server) beside the page on
 * screen, drawn by the page frame (AdminPage: header, tabs, the current tab's
 * description, the content), or the overview on the bare address. The menu's
 * column and the narrow drawer are AdminInterimChrome until the shell's sidebar
 * holds the menu. The tab registry and its gating live in adminTabs.ts; the
 * pages and their tabs in adminPages.ts.
 */
const AdminDashboard = ({ user, onBack, adminPath = {}, onNavigate }: AdminDashboardProps) => {
    const [scopeOverride, setScopeOverride] = useState<AdminScopeKind | null>(null);
    const orgChoice = useAdminOrg(user, [adminPath.seg1, adminPath.seg2, adminPath.seg3].join('/'));

    // The permission test and the tab gates (dashboard/useAdminTabAccess). Platform
    // admin means users.role === 'admin' — NOT the 'all' permission. The server
    // draws the same line (auth/permissions.js requireSuperAdmin), and it
    // deliberately does not honour 'all': that wildcard is reachable from inside
    // a tenant via a role attached to a group. Including it here would render
    // operator-only tabs that then 403 on every request, which reads as a broken
    // console rather than a clean denial.
    const { hasPermission, isSuperAdmin, checkTabAccess, canOpenDashboard, gatesPending } = useAdminTabAccess(user);
    // The menu's pages, and the page on screen: old addresses land on their new place
    // (adminPathAliases); a tab that exists but is not this viewer's is refused on
    // its own address, not swapped.
    const menu = useAdminMenu({ user, choice: orgChoice, isPlatformAdmin: isSuperAdmin, checkTabAccess, adminPath });
    const { activeTab, agentSection, path, firstAllowedTab, isTabAllowed } = menu.resolved;

    const go = (rowPath: string) => onNavigate(rowPath ? `admin/${rowPath}` : 'admin');

    // The subscription gate sends everyone of a cloud organisation without a plan
    // to its licence page; someone who cannot open it is told whom to ask.
    const onOrgLicensePage = adminPath.seg1 === 'organisation' && adminPath.seg2 === 'license';
    // Check if user has ANY admin permission at all
    if (!canOpenDashboard) return <AdminAccessDenied scope={onOrgLicensePage ? 'no-plan' : 'whole'} onBack={onBack} />;

    // Product website — full-screen builder. It escapes the admin chrome
    // entirely (no menu; its menu row carries the full-screen mark,
    // AdminTab.escapesChrome): the builder owns its own TopBar and
    // navigates back / cross-links via onExit / onNavigate. Gating is
    // identical to the tab (checkTabAccess ran above); a forbidden request
    // falls through to the normal chrome + the access-denied state below.
    if (!menu.overview && activeTab === 'product-website' && isTabAllowed) {
        return (
            <div className="h-full bg-[var(--bg-primary)]">
                <ProductWebsitePanel
                    onExit={() => go(firstAllowedTab?.id || 'agents')}
                    onNavigate={onNavigate}
                />
            </div>
        );
    }

    const activeDef = ADMIN_TABS.find(tab => tab.id === activeTab);
    const barView = isTabAllowed ? barViewFor(activeDef, scopeOverride, user, orgChoice, [path.seg2, path.seg3]) : null;
    const renderMenu = (afterSelect: () => void) => (
        <AdminMenu
            sides={menu.sides}
            activePageId={menu.page?.id ?? null}
            overviewActive={menu.overview}
            currentSide={menu.side}
            isPlatformAdmin={isSuperAdmin}
            orgName={orgChoice.homeOrganization?.name ?? null}
            onSelect={(rowPath) => { afterSelect(); go(rowPath); }}
        />
    );

    return (
        <AdminInterimChrome renderMenu={renderMenu} currentLabel={menu.heading.title} onBack={onBack}>
            {menu.overview
                ? <div className="absolute inset-0"><AdminOverview sides={menu.sides} isPlatformAdmin={isSuperAdmin} onSelect={go} /></div>
                : (
                    <AdminPageChromeProvider value={{ tabs: menu.tabs, activeTab: menu.activeRow, onSelectTab: go, home: barView ? <AdminScope view={barView} choice={orgChoice} /> : undefined }}>
                        {isTabAllowed
                            ? (
                                <AdminOrgGate choice={orgChoice}>
                                    <AdminScopeOverrideProvider value={setScopeOverride}>
                                        <AdminTabContent activeTab={activeTab} hasPermission={hasPermission} agentSection={agentSection} adminPath={path} title={menu.heading.title} description={menu.heading.description} />
                                    </AdminScopeOverrideProvider>
                                </AdminOrgGate>
                            )
                            : <RefusedTab pending={gatesPending} noPlan={onOrgLicensePage} />}
                    </AdminPageChromeProvider>
                )}
        </AdminInterimChrome>
    );
};

export default AdminDashboard;

/** Does the viewer have an organisation of their own? */
function hasHomeOrg(user: AdminCurrentUser | null): boolean {
    return homeOrgIdOf(user) !== null;
}

/** What the header's scope says for the active tab (the section and part the URL names), or null for none. */
function barViewFor(tab: AdminTab | undefined, override: AdminScopeKind | null, user: AdminCurrentUser | null, choice: AdminOrgChoice, [section, part]: [string?, string?]): ScopeBarView | null {
    const scope = shownAdminScope({ tab, override, section, hasHomeOrg: hasHomeOrg(user) });
    if (!scope || !tab) return null;
    return scopeBarView({
        scope,
        isPlatformAdmin: choice.isPlatformAdmin,
        fixed: fixedOrgViewOf(tab.id, section, part),
        homeOrgName: choice.homeOrganization?.name ?? null,
    });
}

/**
 * A tab this viewer may not open: the denied page, or a spinner while the
 * licence status that may still open it is being read (a deep link on a fresh
 * load would otherwise flash "access denied").
 */
function RefusedTab({ pending, noPlan }: { pending: boolean; noPlan: boolean }) {
    if (pending) return <PaneSpinner testId="admin-gates-pending" />;
    return <AdminAccessDenied scope={noPlan ? 'no-plan' : 'section'} inSection />;
}

/** The pane's spinner while what decides it is still being read. */
function PaneSpinner({ testId }: { testId: string }) {
    const { t } = useTranslation();
    return (
        <div className="flex h-full items-center justify-center p-6" data-testid={testId}>
            <Spinner size="sm" label={t('common.loading', 'Loading...')} />
        </div>
    );
}

/**
 * The tab content under the dashboard's organisation choice. While an
 * organisation from the URL or this browser is still checked against the
 * organisation list, a spinner stands in, so no section reads with an id that
 * may not exist.
 */
function AdminOrgGate({ choice, children }: { choice: AdminOrgChoice; children: React.ReactNode }) {
    if (choice.pending) return <PaneSpinner testId="admin-org-pending" />;
    return <AdminOrgProvider value={choice}>{children}</AdminOrgProvider>;
}
