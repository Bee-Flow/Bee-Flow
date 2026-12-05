import type React from 'react';
import FlyoutRow from './sidebar/FlyoutRow';
import NavRow from './sidebar/NavRow';
import SidebarFooter from './sidebar/SidebarFooter';
import MoreMenu from './sidebar/MorePanel';
import { TOP } from './sidebar/menuLayout';
import type { DrawnLeaf } from './sidebar/menuView';
import { OwnRowList, type OwnRowsContext } from './sidebar/OwnRows';
import { WorkspaceSwitch, type Workspace, type WorkspaceSide } from './sidebar/ShellRail';
import { selectedPlace } from './sidebar/navSelection';
import { buildPlaces, buildStudioEntry, type NavItem, type NavRowItem, type StudioEntry } from './sidebar/sidebarNav';
import { usesStudioRail } from '../../authedApp/appRoutes';
import { API_BASE } from '../../utils/helpers';
import { isStudioBuilder } from '../admin/Studio/studioNav';
import StudioRail from '../admin/Studio/StudioRail';
import AdminPanel from './sidebar/AdminPanel';
import type { SidebarUser, ResolvedSidebarProps } from './Sidebar.types';
import { type SidebarState } from './Sidebar.types2';

/** The sides of the switch: Chat always, Studio for someone who builds, Admin for someone who may open the dashboard. */
export function workspaceSides(p: ResolvedSidebarProps, s: SidebarState): WorkspaceSide[] {
    const studio = studioEntry(p, s);
    return [
        { key: 'chats', onSelect: () => p.onNavigate('agents') },
        ...(studio ? [{ key: 'studio' as const, onSelect: studio.onOpen }] : []),
        ...(hasAdminSide(p, s) ? [{ key: 'admin' as const, onSelect: () => p.onNavigate('admin') }] : []),
    ];
}

/**
 * The Admin side: whoever may open the dashboard (the profile menu's row asks the same), not on a phone (the dashboard
 * is not offered there) and not in Simple Mode (the rule of the search's admin place). On an admin page it is there
 * in Simple Mode too: a dashboard opened by its address has its menu, and the lit half says where you are.
 */
function hasAdminSide(p: ResolvedSidebarProps, s: SidebarState): boolean {
    return s.canOpenDashboard && !p.isMobile && (!s.simpleMode || p.currentPage === 'admin');
}

/** The switch in the header of the open menu, or null for someone with one side. */
export function headerSwitch(p: ResolvedSidebarProps, s: SidebarState): React.ReactNode {
    const sides = workspaceSides(p, s);
    return sides.length > 1 ? <WorkspaceSwitch t={s.t} value={currentWorkspace(p, s)} sides={sides} layout="header" /> : null;
}

/** The side on screen: Studio on a Studio page (for someone who has it), Admin on an admin page (likewise), else Chat. */
export function currentWorkspace(p: ResolvedSidebarProps, s: SidebarState): Workspace {
    if (showsStudioPanel(p, s)) return 'studio';
    return showsAdminPanel(p, s) ? 'admin' : 'chats';
}

/** An admin page, for someone the dashboard opens for: anyone else gets its refusal beside the Chat menu. */
function showsAdminPanel(p: ResolvedSidebarProps, s: SidebarState): boolean {
    return p.currentPage === 'admin' && hasAdminSide(p, s);
}

/** The panel of the side on screen when it is Studio's or Admin's (null: none at all), or undefined for Chat's. */
export function workspacePanel(p: ResolvedSidebarProps, s: SidebarState, slots: { footer?: React.ReactNode } = {}) {
    const studio = studioPanel(p, s, slots);
    return studio === undefined ? adminPanel(p, s, slots) : studio;
}

/**
 * The admin menu's panel, or undefined when the side on screen is not Admin. The sidebar draws the frame; the menu
 * itself is the dashboard's, put in the panel's slot through a portal (sidebar/AdminMenuSlot).
 */
function adminPanel(p: ResolvedSidebarProps, s: SidebarState, slots: { footer?: React.ReactNode } = {}) {
    if (!showsAdminPanel(p, s)) return undefined;
    return (
        <AdminPanel
            t={s.t}
            sides={headerSwitch(p, s)}
            isMobile={p.isMobile}
            onCollapse={p.isMobile ? p.onClose : p.toggleSidebar}
            onOpenSearch={p.onOpenSearch}
            footer={slots.footer}
        />
    );
}

function showsStudioPanel(p: ResolvedSidebarProps, s: SidebarState): boolean {
    return usesStudioRail(p.currentPage, p.studioRoute?.section) && !p.isMobile && s.access.canSeeStudio;
}

/**
 * The account and its menu: `inPanel`, a row at the foot of the open menu with the bell (`trailing`) beside it; else
 * at the bottom of the icon rail of the shut menu (the menu opens beside it).
 */
export function accountFooter(p: ResolvedSidebarProps, s: SidebarState, profileRef: React.RefObject<HTMLDivElement | null>, inPanel = false, trailing: React.ReactNode = null) {
    return (
        <SidebarFooter
            isOpen={inPanel}
            trailing={trailing}
            user={p.user}
            t={s.t}
            profileRef={profileRef}
            showProfileMenu={s.showProfileMenu}
            setShowProfileMenu={s.setShowProfileMenu}
            showSettings={p.showSettings}
            activeMore={s.more.active}
            onNavigate={p.onNavigate}
            onLogout={p.onLogout}
        />
    );
}

/**
 * The Studio menu, or undefined when the side on screen is not Studio (null: an open automation hides the menu
 * altogether). `slots`: the account for its foot.
 *
 * On /app/studio* the panel is Studio's own (H1). Three conditions, each load-bearing:
 *   usesStudioRail(page, section) — the page IS Studio (the Approvals slice is not: it is a place under More).
 *   !isMobile — a phone keeps the ordinary panel (canSeeStudio is false there anyway).
 *   canSeeStudio — someone who never had Studio does not get its panel either; a deep link to a section they may
 *     open still renders it, with the panel they know beside it.
 */
function studioPanel(p: ResolvedSidebarProps, s: SidebarState, slots: { footer?: React.ReactNode } = {}) {
    const { access } = s;
    if (!showsStudioPanel(p, s)) return undefined;
    if (s.studioMenuHidden) return null;
    return (
        <StudioRail
            sections={access.studioSections}
            studioCounts={access.data.studioCounts}
            activeSection={p.studioRoute?.section || null}
            onNavigate={p.onNavigate}
            // The pill and Ctrl+K open the one search the hub shows everywhere.
            onOpenSearch={p.onOpenSearch}
            // Start is a builder's dashboard; someone who has Studio for a section or two gets just those.
            showStart={isStudioBuilder(p.user)}
            onCollapse={p.isMobile ? p.onClose : p.toggleSidebar}
            sides={headerSwitch(p, s)}
            footer={slots.footer}
        />
    );
}

/**
 * The fixed places of the menu, as data (sidebar/sidebarNav.tsx): Agents, Cowork, Documents, Projects. The same for
 * everyone. Exactly one thing is lit: a place, a row of the person's own (a kept place of More, or one thing of it),
 * or More. Cowork's count includes what waits there.
 */
function sidebarNav(p: ResolvedSidebarProps, s: SidebarState): NavRowItem[] {
    return buildPlaces({
        t: s.t, onNavigate: p.onNavigate, selected: s.own.view.ownPlaceLit ? null : selectedPlace({ ...p, pathname: s.pathname }),
        onOpenAgents: p.onOpenMarketplace,
        coworkWaiting: s.workCounts.waiting,
        showProjects: s.showProjects,
    });
}

/** What the rows of the person's own menu need: how each kind opens (on a phone the drawer closes first). */
export function ownRowsContext(p: ResolvedSidebarProps, s: SidebarState): OwnRowsContext {
    const closeDrawer = () => { if (p.isMobile) p.onClose?.(); };
    const onNavigate = (page: string) => { closeDrawer(); p.onNavigate(page); };
    const onOpen = (leaf: DrawnLeaf) => {
        if (leaf.project) { closeDrawer(); p.onOpenProject?.(leaf.project); }
        else if (leaf.agent) { closeDrawer(); p.onSelectAgent(leaf.agent); }
        else if (leaf.page) onNavigate(leaf.page);
    };
    return { t: s.t, own: s.own, isMobile: p.isMobile, onOpen, onNavigate };
}

/**
 * The places, what the person keeps directly in the menu, and More: rows of the open menu or icons of the rail (by
 * `p.isOpen`). The rail also shows what is in the person's categories (it has no headings to fold them under).
 */
export function menuRows(p: ResolvedSidebarProps, s: SidebarState): React.ReactNode {
    const { places, pins, togglePin, lit, active } = s.more;
    const { view } = s.own;
    const ctx = ownRowsContext(p, s);
    return (
        <>
            {sidebarNav(p, s).map(navRowRenderer(p, s))}
            <OwnRowList ctx={ctx} leaves={view.top} isOpen={p.isOpen} />
            {!p.isOpen && view.groups.map((group) => <OwnRowList key={group.id} ctx={ctx} leaves={group.items} isOpen={false} />)}
            {/* Nothing behind it (Help is in the account menu): no More. */}
            {places.length > 0 && <MoreMenu t={s.t} places={places} pins={pins} onTogglePin={togglePin} onNavigate={p.onNavigate}
                onAddToMenu={() => s.own.setAdding(TOP)} lit={lit} active={active} isOpen={p.isOpen} isMobile={p.isMobile} />}
        </>
    );
}

/**
 * The way into Studio, or null. `studioSections.length` is part of the
 * gate: a builder permission says this person may BUILD, the sections say
 * there is something to build with.
 */
function studioEntry(p: ResolvedSidebarProps, s: SidebarState): StudioEntry | null {
    const { access } = s;
    return buildStudioEntry({
        onNavigate: p.onNavigate, currentPage: p.currentPage,
        user: p.user,
        studioSections: access.canSeeStudio && access.studioSections.length > 0 ? access.studioSections : null,
    });
}

/**
 * Flyout-panel and nav rows render in sidebar/FlyoutRow and sidebar/NavRow;
 * this adapter threads Sidebar's state through as props (renderFlyoutRow is
 * also handed to NavRow for its panel).
 */
function navRowRenderer(p: ResolvedSidebarProps, s: SidebarState) {
    const { flyouts, access, t, locale } = s;
    const renderFlyoutRow = (item: NavItem) => (
        <FlyoutRow
            key={item.key}
            item={item}
            recentItemsFor={access.data.recentItemsFor}
            subFlyout={flyouts.subFlyout}
            closeFlyout={flyouts.closeFlyout}
            loadSectionItems={access.data.loadSectionItems}
            hoverSubFlyout={flyouts.hoverSubFlyout}
            scheduleSubFlyoutClose={flyouts.scheduleSubFlyoutClose}
            onNavigate={p.onNavigate}
            t={t}
            locale={locale}
        />
    );
    const renderNavRow = (item: NavRowItem) => (
        <NavRow
            key={item.key}
            item={item}
            isOpen={p.isOpen}
            isMobile={p.isMobile}
            flyout={flyouts.flyout}
            openFlyout={flyouts.openFlyout}
            hoverFlyout={flyouts.hoverFlyout}
            closeFlyout={flyouts.closeFlyout}
            scheduleFlyoutClose={flyouts.scheduleFlyoutClose}
            renderFlyoutRow={renderFlyoutRow}
        />
    );
    return renderNavRow;
}

/** White-label override: the org's uploaded logo, in self-hosted deploys only. */
export function orgBrandOf(user: SidebarUser | null | undefined, deploymentMode: string | undefined) {
    const logo = user?.organization?.logo;
    const logoUrl = logo ? (logo.startsWith('/') ? `${API_BASE}${logo}` : logo) : null;
    if (deploymentMode !== 'self-hosted' || !logoUrl) return null;
    return { logoUrl, altText: user?.organization?.name || 'Organization' };
}
