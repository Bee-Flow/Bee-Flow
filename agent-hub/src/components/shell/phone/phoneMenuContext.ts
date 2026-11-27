import { createContext, useContext } from 'react';
import { useViewport } from '@/hooks/useViewport';

/**
 * How a screen on a phone opens the sidebar drawer. The hub provides it
 * (AgentHub.tsx); a screen's own top bar shows the menu button through
 * PhoneMenuButton, and a screen without a bar of its own gets PhoneTopBar.
 * Outside the hub (a test, an embed) there is no drawer and so no button.
 */
export const PhoneMenuContext = createContext<(() => void) | null>(null);

/** The drawer opener, only on a phone inside the hub; null elsewhere. */
export function usePhoneMenu(): (() => void) | null {
    const openMenu = useContext(PhoneMenuContext);
    const { isMobile } = useViewport();
    return isMobile ? openMenu : null;
}
