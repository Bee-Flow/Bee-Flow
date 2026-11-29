import type React from 'react';
import NotificationCenter from './NotificationCenter';
import FlyoutRow from './sidebar/FlyoutRow';
import NavRow from './sidebar/NavRow';
import SidebarFooter from './sidebar/SidebarFooter';
import WorkspaceSwitch, { type Workspace, type WorkspaceSide } from './sidebar/WorkspaceSwitch';
import { APPS_LIST_LIMIT, buildAppsSections, isAppsPage } from './sidebar/appsWorkspace';
import { selectedPlace } from './sidebar/navSelection';
import { buildPlaces, buildToolboxNav, buildStudioEntry, type NavItem, type NavRowItem, type StudioEntry } from './sidebar/sidebarNav';
import { usesStudioRail } from '../../authedApp/appRoutes';
import { API_BASE } from '../../utils/helpers';
import { isStudioBuilder } from '../admin/Studio/studioNav';
import StudioRail from '../admin/Studio/StudioRail';
import type { SidebarUser, ResolvedSidebarProps } from './Sidebar.types';
import { type SidebarState } from './Sidebar.types2';

/**
 * The Chat · Apps · Studio switch under the logo row (Tom, 2026-11-29): the sides this person has, and the one on
 * screen. Chat always; Apps for someone with an application, a form, a webpage or the meetings; Studio for someone
 * who builds. Null while there is only Chat.
 */
export function workspaceSwitch(p: ResolvedSidebarProps, s: SidebarState, value: Workspace) {
    const studio = studioEntry(p, s);
    const appsLanding = buildAppsSections(appsSectionsOptions(p, s))[0] ?? null;
    const sides: WorkspaceSide[] = [
        { key: 'chats', onSelect: () => p.onNavigate('agents') },
        ...(appsLanding?.onClick ? [{ key: 'apps' as const, onSelect: appsLanding.onClick }] : []),
        ...(studio ? [{ key: 'studio' as const, onSelect: studio.onOpen }] : []),
    ];
    if (sides.length < 2) return null;
    return (vertical: boolean) => <WorkspaceSwitch t={s.t} value={value} sides={sides} vertical={vertical} />;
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

/** The footer: the account and its menu. */
export function accountFooter(p: ResolvedSidebarProps, s: SidebarState, isOpen: boolean, profileRef: React.RefObject<HTMLDivElement | null>) {
    return (
        <SidebarFooter
            isOpen={isOpen}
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
 * The rail that replaces this sidebar, or undefined when none does (null: the
 * Studio rail is hidden by an open automation).
 *
 * The Studio rail (H1): on /app/studio* the workspace swaps THIS sidebar for
 * Studio's own 240px rail. The swap happens here rather than in AuthedApp
 * because AuthedApp does not render a Sidebar at all (AgentHub does), and
 * because whether we are below the mobile breakpoint is a fact only this
 * component holds. Three conditions, each load-bearing:
 *   usesStudioRail(page, section) — the page IS Studio (the Approvals slice
 *     included: the rail lists it).
 *   !isMobile — a phone keeps the ordinary sidebar (canSeeStudio is false
 *     there anyway).
 *   canSeeStudio — someone who never had a Studio entry does not get a Studio
 *     rail either; a deep link to a section they may open still renders it,
 *     with the sidebar they know beside it.
 *
 * A project is NOT a rail any more (proposal 4.1): it opens inside the
 * normal shell, the sidebar keeps its structure and Projects is the selected
 * place; the project's own tabs are in its page.
 */
export function sidebarRail(p: ResolvedSidebarProps, s: SidebarState, profileRef: React.RefObject<HTMLDivElement | null>) {
    const { access } = s;
    if (usesStudioRail(p.currentPage, p.studioRoute?.section) && !p.isMobile && access.canSeeStudio) {
        if (s.studioMenuHidden) return null;
        return (
            <StudioRail
                sections={access.studioSections}
                studioCounts={access.data.studioCounts}
                activeSection={p.studioRoute?.section || null}
                onNavigate={p.onNavigate}
                // The pill and Ctrl+K open the one search the hub shows everywhere.
                onOpenSearch={p.onOpenSearch}
                user={p.user}
                onLogout={p.onLogout}
                currentPage={p.currentPage}
                showSettings={p.showSettings}
                isMobile={p.isMobile}
                simpleMode={s.simpleMode}
                profileRef={profileRef}
                showProfileMenu={s.showProfileMenu}
                setShowProfileMenu={s.setShowProfileMenu}
                // Approvals is not a Studio section (hiddenFromNav), so it
                // goes over as its own pair: the rail lists it for someone
                // who is part of an approval, not for everyone who may browse
                // the queue. (This sidebar has no Approvals row: approvals
                // are in Cowork's "Waiting for you" and in the bell.)
                canBrowseApprovals={access.canBrowseApprovals && access.hasApprovals}
                pendingApprovalCount={access.pendingApprovalCount}
                // The bell travels with every rail: mentions and approvals
                // arrive there, whichever sidebar is on screen.
                headerExtra={<NotificationCenter variant="icon" />}
                // Start is a builder's dashboard; someone who has Studio for a
                // section or two gets just those.
                showStart={isStudioBuilder(p.user)}
                // The Chat · Apps · Studio switch, with Studio on.
                workspace={workspaceSwitch(p, s, 'studio')?.(false) ?? null}
            />
        );
    }
    return undefined;
}

/**
 * The nav rows, as data (sidebar/sidebarNav.tsx), for the side on screen. Chat: the places (Agents, Cowork,
 * Documents, Projects). Apps (on an Apps page or the meetings): its sections and, below them, the items under a
 * heading per kind. Apps and forms count only once something is published: a directory of nothing is a dead end.
 * Approvals is not a row (Cowork's count includes what waits there).
 */
export function sidebarNav(p: ResolvedSidebarProps, s: SidebarState) {
    const { access, t } = s;
    const { data } = access;
    const workspace: Workspace = isAppsPage(p.currentPage) ? 'apps' : 'chats';
    const options = appsSectionsOptions(p, s);
    const places = workspace === 'apps'
        ? buildAppsSections(options)
        : buildPlaces({
            t, onNavigate: p.onNavigate, selected: selectedPlace(p),
            onOpenAgents: p.onOpenMarketplace,
            coworkWaiting: s.workCounts.waiting,
            showProjects: s.showProjects,
        });
    const items = workspace === 'apps' ? buildToolboxNav({
        t, onNavigate: p.onNavigate, currentPage: p.currentPage, limit: APPS_LIST_LIMIT,
        publishedApps: options.apps ? data.publishedApps : null,
        publishedForms: options.forms ? data.publishedForms : null,
        webpages: access.toolboxWebpages,
    })?.flyout?.groups ?? [] : [];
    return { workspace, places, items };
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
