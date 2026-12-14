import { useEffect } from 'react';
import type { Dispatch, SetStateAction } from 'react';

/**
 * How any screen opens the one search: Ctrl/Cmd+K from anywhere in the hub,
 * the magnifier of a phone screen, the search field of the sidebar and a
 * project's search button. Those that sit outside the hub's state ask for it
 * with an event, so no screen needs a prop threaded down to it.
 */

const OPEN_SEARCH_EVENT = 'beeflow:open-search';

/** Opens the search overlay (where the hub listens; a no-op outside it). */
export function openGlobalSearch(): void {
    window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));
}

/** Is this key press Ctrl+K (Cmd+K on a Mac), without Shift or Alt? */
export function isSearchHotkey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): boolean {
    return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k';
}

/** A mounted Studio surface can own Ctrl+K locally. Check on each key
 * press because the hub and Studio rail both outlive the surface. */
export function hasLocalQuickOpen(): boolean {
    return !!document.querySelector('[data-quick-open-owner]');
}

/** The hub's half: Ctrl/Cmd+K toggles the overlay, the event opens it. */
export function useSearchHotkey(setOpen: Dispatch<SetStateAction<boolean>>): void {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!isSearchHotkey(e) || e.defaultPrevented || hasLocalQuickOpen()) return;
            e.preventDefault();
            setOpen((prev) => !prev);
        };
        const onOpen = () => setOpen(true);
        window.addEventListener('keydown', onKey);
        window.addEventListener(OPEN_SEARCH_EVENT, onOpen);
        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener(OPEN_SEARCH_EVENT, onOpen);
        };
    }, [setOpen]);
}
