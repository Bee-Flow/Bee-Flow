import { useCallback, useState } from 'react';
import { scopedKey } from '../utils/scopedStorage';
import { logger } from '../utils/logger';

/*
 * The sidebar's open/collapsed choice, per person, so a collapse survives a
 * reload. It is read in the hub's first render, before the shell has told
 * scopedStorage who is signed in, so the person's id is passed in and the
 * scoped key is built here.
 */
const KEY = 'sidebar_open';

/** The person's last choice, or `fallback` when there is none. */
export function rememberedSidebarOpen(userId: string | null | undefined, fallback: boolean): boolean {
    if (!userId) return fallback;
    try {
        const v = localStorage.getItem(scopedKey(userId, KEY));
        if (v === '1') return true;
        if (v === '0') return false;
    } catch (err) { logger.debug('sidebar memory unreadable', err); }
    return fallback;
}

/** Remember an explicit open or collapse. */
export function rememberSidebarOpen(userId: string | null | undefined, open: boolean): void {
    if (!userId) return;
    try { localStorage.setItem(scopedKey(userId, KEY), open ? '1' : '0'); } catch (err) { logger.debug('sidebar memory not saved', err); }
}

/**
 * The hub's sidebar state: open on every width that has a rail (768 px and
 * up) unless the person collapsed it last time or a preview asks for it
 * collapsed; phones start closed. Only an explicit toggle is remembered, not
 * the automatic collapse while Studio or a project rail is on screen.
 */
export function useRememberedSidebar(userId: string | null | undefined, previewCollapsed: boolean) {
    const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 768 && !previewCollapsed
        && rememberedSidebarOpen(userId, true));
    const toggleSidebar = useCallback(() => {
        setSidebarOpen((open) => {
            if (window.innerWidth >= 768) rememberSidebarOpen(userId, !open);
            return !open;
        });
    }, [userId]);
    return { sidebarOpen, setSidebarOpen, toggleSidebar };
}
