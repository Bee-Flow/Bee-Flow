import React, { useState, useRef, useEffect } from 'react';
import { useActiveCoworkCount } from './sidebar/useActiveCoworkCount';
import { useSidebarAccess } from './sidebar/useSidebarAccess';
import { useSidebarFlyouts } from './sidebar/useSidebarFlyouts';
import useOutsideDismiss from '../../hooks/useOutsideDismiss';
import { useStudioMenuHidden } from '../../hooks/useStudioChrome';
import { useTranslation } from '../../hooks/useTranslation';
import { useTheme } from '../appearance/ThemeContext';
import type { ResolvedSidebarProps } from './Sidebar.types';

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
    // Studio + Apps flyout panels — state, grace timers and dismissal all live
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
    const coworkCounts = useActiveCoworkCount(p.currentPage);
    // The refs travel apart from the rest, which render reads freely.
    const s = {
        t, locale, showProfileMenu, setShowProfileMenu, studioMenuHidden, access,
        flyouts,
        coworkCounts,
        // The person's own Simple Mode (until it is removed) hides Projects
        // and Meetings. A phone is not Simple Mode: its drawer has exactly
        // the desktop places (proposal 4.8).
        simpleMode: !!p.user?.simpleMode,
    };
    return { s, profileRef, scrollRef };
}

export type SidebarState = ReturnType<typeof useSidebarState>['s'];

/** The sidebar itself: logo bar, pinned nav, the scrolling middle and the account footer. */
export interface SidebarPanelProps {
    p: ResolvedSidebarProps;
    s: SidebarState;
    profileRef: React.RefObject<HTMLDivElement | null>;
    scrollRef: React.RefObject<HTMLDivElement | null>;
}

/** Pinned and the recent chats, in the scrolling middle. */
export interface SidebarListsProps {
    p: ResolvedSidebarProps;
    s: SidebarState;
}
