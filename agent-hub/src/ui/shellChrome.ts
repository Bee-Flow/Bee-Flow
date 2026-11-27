import { createContext, useContext, useLayoutEffect } from 'react';
import { useViewport } from '@/hooks/useViewport';

/**
 * What a page needs from the shell around it, without importing the shell:
 * the phone drawer and the one search. The hub (AgentHub.tsx) provides both;
 * outside the hub (a test, an embed, the gallery) there is neither, and the
 * PageHeader shows no menu or search button.
 */

/** Opens the sidebar drawer on a phone. */
export const PhoneMenuContext = createContext<(() => void) | null>(null);

/** Opens the one search (the sidebar field, Ctrl+K). */
export const ShellSearchContext = createContext<(() => void) | null>(null);

/**
 * Set by the shell's fallback phone bar (PhoneTopBar) around a page: a
 * PageHeader inside reports itself, and the fallback bar steps aside, so a
 * phone never shows two top bars.
 */
export const PhoneBarContext = createContext<((pageHasHeader: boolean) => void) | null>(null);

/** The drawer opener, only on a phone inside the hub; null elsewhere. */
export function usePhoneMenu(): (() => void) | null {
    const openMenu = useContext(PhoneMenuContext);
    const { isMobile } = useViewport();
    return isMobile ? openMenu : null;
}

/** The search opener, or null outside the hub. */
export function useShellSearch(): (() => void) | null {
    return useContext(ShellSearchContext);
}

/** A PageHeader tells the fallback phone bar around it (if any) that the page has its own header. */
export function useReportPageHeader(): void {
    const report = useContext(PhoneBarContext);
    useLayoutEffect(() => {
        if (!report) return undefined;
        report(true);
        return () => report(false);
    }, [report]);
}
