import React, { useState, useRef, useEffect } from 'react';
import { useSidebarAccess } from './sidebar/useSidebarAccess';
import { useSidebarFlyouts } from './sidebar/useSidebarFlyouts';
import useOutsideDismiss from '../../hooks/useOutsideDismiss';
import { useStudioMenuHidden } from '../../hooks/useStudioChrome';
import { useTranslation } from '../../hooks/useTranslation';
import { useLocation } from '../../router/history';
import { canOpenProjects } from '../../authedApp/projectsAccess';
import { settingsTabFromPath } from '../../authedApp/settingsRoutes';
import { activeMore, morePlaces, type PinnableId } from '../../authedApp/morePlaces';
import { TOP, keptPlaceIds } from './sidebar/menuLayout';
import { chatSurfaceActive } from './sidebar/navSelection';
import { useMenuLinks } from './sidebar/useMenuLinks';
import { useOwnMenu, type OwnMenu } from './sidebar/useOwnMenu';
import { useTheme } from '../appearance/ThemeContext';
import { useWorkCounts } from '../cowork/workCounts';
import { useAdminTabAccess } from '../admin/dashboard/useAdminTabAccess';
import type { ResolvedSidebarProps } from './Sidebar.types';

/** The places of More kept in the menu, and the pin of one: in the menu, or out of it. */
function placePins(own: OwnMenu) {
    const pins = keptPlaceIds(own.layout);
    const togglePin = (id: PinnableId) => (pins.includes(id) ? own.remove({ kind: 'place', id }) : own.keep({ kind: 'place', id }, TOP));
    return { pins, togglePin };
}

/**
 * Everything the sidebar holds or reads before it renders: the open sections,
 * the profile menu, the flyouts and what this person may see.
 */
export function useSidebarState(p: ResolvedSidebarProps) {
    const { t, locale } = useTranslation();
    const [showProfileMenu, setShowProfileMenu] = useState(false);
    // An open automation can hide the Studio menu (see hooks/useStudioChrome).
    const studioMenuHidden = useStudioMenuHidden();
    useTheme();
    const access = useSidebarAccess({ user: p.user, isMobile: p.isMobile, currentPage: p.currentPage, hasPermissionProp: p.hasPermission });
    const profileRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    // Flyout panels — state, grace timers and dismissal all live
    // in useSidebarFlyouts (called here so the state stays on Sidebar's fiber).
    const flyouts = useSidebarFlyouts(scrollRef);
    // A panel belongs to the sidebar as it was when it opened: collapsing it,
    // a rail taking over, or going to another page closes it, or it would come
    // back on its own, floating beside a different sidebar.
    const { closeFlyout } = flyouts;
    const railKey = p.studioRoute?.section ?? '';
    useEffect(() => { closeFlyout(); }, [closeFlyout, p.isOpen, p.currentPage, railKey]);
    // Close profile menu on outside click
    useOutsideDismiss(profileRef, () => setShowProfileMenu(false), { enabled: showProfileMenu, defer: false });
    // What waits for this person (assignments and approvals: the Cowork
    // place's count) and what runs now, from the reads the bell counts with,
    // so the two always show the same number.
    const workCounts = useWorkCounts();
    const simpleMode = !!p.user?.simpleMode;
    // The admin dashboard opens for this person: the gates the dashboard and the profile menu's row apply.
    const { canOpenDashboard } = useAdminTabAccess(p.user);
    // Projects as a place: the projects licence, the person's feature flag not
    // off, and not the person's own Simple Mode (removed in a later round;
    // until then it keeps meaning what it meant).
    const showProjects = canOpenProjects({ user: p.user, hasLicenseFeature: access.hasLicenseFeature });
    // More: what this person has behind it and which of it is on screen. Settings is one page; the address says
    // whether it is the Learning Center or Help.
    const { pathname } = useLocation();
    const places = morePlaces(t, access.more);
    const active = activeMore({ currentPage: p.currentPage, showSettings: p.showSettings, settingsTab: settingsTabFromPath(pathname), studioSection: p.studioRoute?.section, pathname, showMarketplace: p.showMarketplace });
    // The person's own menu: what they keep directly in it, under Pinned and in their categories (a place of More,
    // a pinned project, a favourite agent, an app, a form), and every change to it.
    const { links, adminSource } = useMenuLinks({
        t, locale, user: p.user, studioSections: access.studioSections, canSeeStudio: access.canSeeStudio,
        canOpenAdmin: canOpenDashboard && !p.isMobile && !simpleMode,
    });
    const own = useOwnMenu({
        t, places, lists: access.moreLists, links, showProjects,
        projects: p.projects, agents: p.agents, favorites: p.favorites, onToggleFavorite: p.onToggleFavorite,
        activeMore: active, pathname,
        activeProjectId: p.currentPage === 'projects' ? p.activeProject?.id ?? null : null,
        activeAgentId: chatSurfaceActive(p) && !p.directChatMode ? p.selectedAgent?.id ?? null : null,
    });
    const more = { places, ...placePins(own), active, lit: own.view.moreLit };
    // The refs travel apart from the rest, which render reads freely.
    const s = {
        t, locale, showProfileMenu, setShowProfileMenu, studioMenuHidden, access,
        flyouts,
        workCounts,
        own,
        // Reads the admin pages while the person's own menu needs them.
        adminPagesSource: adminSource(own.wantsAdminPages),
        more,
        pathname,
        showProjects,
        // The person's own Simple Mode (until it is removed) hides Projects
        // (and Tasks and Meetings, under More). A phone is not Simple Mode: its drawer has exactly
        // the desktop places (proposal 4.8).
        simpleMode,
        canOpenDashboard,
    };
    return { s, profileRef, scrollRef };
}

export type SidebarState = ReturnType<typeof useSidebarState>['s'];

/** The sidebar itself: logo bar, the places, the chat lists and the account footer. */
export interface SidebarPanelProps {
    p: ResolvedSidebarProps;
    s: SidebarState;
    profileRef: React.RefObject<HTMLDivElement | null>;
    scrollRef: React.RefObject<HTMLDivElement | null>;
    /** The menu was just opened from its collapsed state: it slides in. */
    slideIn: boolean;
    /** The slide-in has played: it does not play again when the panel mounts again (Studio back to Chat). */
    onSlidIn?: () => void;
}

/** Pinned (when something is pinned) and the recent chats, which scroll. */
export interface SidebarListsProps {
    p: ResolvedSidebarProps;
    s: SidebarState;
    scrollRef: React.RefObject<HTMLDivElement | null>;
}
