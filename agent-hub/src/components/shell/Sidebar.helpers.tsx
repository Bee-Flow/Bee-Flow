import type React from 'react';
import FlyoutRow from './sidebar/FlyoutRow';
import NavRow from './sidebar/NavRow';
import SidebarFooter from './sidebar/SidebarFooter';
import type { Workspace, WorkspaceSide } from './sidebar/ShellRail';
import { buildAppsSections, isAppsPage } from './sidebar/appsWorkspace';
import { selectedPlace } from './sidebar/navSelection';
import { buildPlaces, buildStudioEntry, type NavItem, type NavRowItem, type StudioEntry } from './sidebar/sidebarNav';
import { usesStudioRail } from '../../authedApp/appRoutes';
import { API_BASE } from '../../utils/helpers';
import { isStudioBuilder } from '../admin/Studio/studioNav';
import StudioRail from '../admin/Studio/StudioRail';
import type { SidebarUser, ResolvedSidebarProps } from './Sidebar.types';
import { type SidebarState } from './Sidebar.types2';

/** From this many sections on, Apps is a side of its own; fewer sit among the places of the one menu. */
const APPS_SIDE_MIN = 3;

/**
 * Whether this person has sides to switch between (GUI review 2026-11-30): someone who builds, or someone with
 * enough in Apps to fill a side. A member with Chat and, say, the meetings has one menu and no icon rail: a whole
 * panel for one row was a mode switch that hid a daily place.
 */
export function hasSides(p: ResolvedSidebarProps, s: SidebarState): boolean {
    return !!studioEntry(p, s) || showsStudioPanel(p, s) || buildAppsSections(appsSectionsOptions(p, s)).length >= APPS_SIDE_MIN;
}

/**
 * The sides of the icon rail (Tom, 2026-11-29): Chat always; Apps for someone with an application, a form, a webpage
 * or the meetings; Studio for someone who builds. Chat alone for someone without sides.
 */
export function workspaceSides(p: ResolvedSidebarProps, s: SidebarState): WorkspaceSide[] {
    if (!hasSides(p, s)) return [{ key: 'chats', onSelect: () => p.onNavigate('agents') }];
    const studio = studioEntry(p, s);
    const hasApps = buildAppsSections(appsSectionsOptions(p, s)).length > 0;
    return [
        { key: 'chats', onSelect: () => p.onNavigate('agents') },
        // Apps opens on its Start page, as Studio does.
        ...(hasApps ? [{ key: 'apps' as const, onSelect: () => p.onNavigate('toolbox') }] : []),
        ...(studio ? [{ key: 'studio' as const, onSelect: studio.onOpen }] : []),
    ];
}

/** The side on screen: Studio on a Studio page (for someone who has it), Apps on an Apps page, else Chat. */
export function currentWorkspace(p: ResolvedSidebarProps, s: SidebarState): Workspace {
    if (showsStudioPanel(p, s)) return 'studio';
    return hasSides(p, s) && isAppsPage(p.currentPage) ? 'apps' : 'chats';
}

function showsStudioPanel(p: ResolvedSidebarProps, s: SidebarState): boolean {
    return usesStudioRail(p.currentPage, p.studioRoute?.section) && !p.isMobile && s.access.canSeeStudio;
}

/** What the Apps side holds for this person (the same gates as the Apps page). */
function appsSectionsOptions(p: ResolvedSidebarProps, s: SidebarState) {
    const { access } = s;
    const { data } = access;
    return {
        t: s.t, onNavigate: p.onNavigate, currentPage: p.currentPage,
        apps: data.canSeeApps && data.hasApps,
        forms: data.canSeeForms && data.hasForms && !p.isMobile,
        webpages: !!access.toolboxWebpages,
        meetings: access.canSeeMeetings && !s.simpleMode,
    };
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
            isMobile={p.isMobile}
            user={p.user}
            t={s.t}
            profileRef={profileRef}
            showProfileMenu={s.showProfileMenu}
            setShowProfileMenu={s.setShowProfileMenu}
            _simpleMode={s.simpleMode}
            currentPage={p.currentPage}
            showSettings={p.showSettings}
            onNavigate={p.onNavigate}
            onLogout={p.onLogout}
        />
    );
}

/**
 * The Studio menu, or undefined when the side on screen is not Studio (null: an open automation hides the menu
 * altogether). `slots`: the switch for its header and the account for its foot.
 *
 * On /app/studio* the panel is Studio's own (H1). Three conditions, each load-bearing:
 *   usesStudioRail(page, section) — the page IS Studio (the Approvals slice included: the panel lists it).
 *   !isMobile — a phone keeps the ordinary panel (canSeeStudio is false there anyway).
 *   canSeeStudio — someone who never had Studio does not get its panel either; a deep link to a section they may
 *     open still renders it, with the panel they know beside it.
 */
export function studioPanel(p: ResolvedSidebarProps, s: SidebarState, slots: { sides?: React.ReactNode; footer?: React.ReactNode } = {}) {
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
            // Approvals is not a Studio section (hiddenFromNav), so it goes over as its own pair: the panel lists it
            // for someone who is part of an approval, not for everyone who may browse the queue.
            canBrowseApprovals={access.canBrowseApprovals && access.hasApprovals}
            pendingApprovalCount={access.pendingApprovalCount}
            // Start is a builder's dashboard; someone who has Studio for a section or two gets just those.
            showStart={isStudioBuilder(p.user)}
            onCollapse={p.isMobile ? p.onClose : p.toggleSidebar}
            sides={slots.sides}
            footer={slots.footer}
        />
    );
}

/**
 * The nav rows, as data (sidebar/sidebarNav.tsx), for the side on screen. Chat: the places (Agents, Cowork,
 * Documents, Projects), and for someone without sides what they have in Apps (the meetings, an app). Apps (on an
 * Apps page or the meetings): its sections; the page shows what is in them.
 * Apps and forms count only once something is published: a directory of nothing is a dead end.
 * Approvals is not a row (Cowork's count includes what waits there).
 */
export function sidebarNav(p: ResolvedSidebarProps, s: SidebarState) {
    const { t } = s;
    const sided = hasSides(p, s);
    const workspace: Workspace = sided && isAppsPage(p.currentPage) ? 'apps' : 'chats';
    const options = appsSectionsOptions(p, s);
    const places = workspace === 'apps'
        ? buildAppsSections({ ...options, start: true })
        : [
            ...buildPlaces({
                t, onNavigate: p.onNavigate, selected: selectedPlace(p),
                onOpenAgents: p.onOpenMarketplace,
                coworkWaiting: s.workCounts.waiting,
                showProjects: s.showProjects,
            }),
            // Without sides, what Apps holds for this person (the meetings, an app) is a place like the others.
            ...(sided ? [] : buildAppsSections(options)),
        ];
    return { workspace, places };
}

/**
 * The profile menu's Studio line, or null. `studioSections.length` is part of the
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
export function navRowRenderer(p: ResolvedSidebarProps, s: SidebarState) {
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
