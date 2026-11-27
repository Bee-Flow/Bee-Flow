// Browser-URL sync for the hub: the address mirrors the selected agent and
// conversation. Uses the first 8 characters of ids for short URLs.
import { pageFromPath } from '../authedApp/appRoutes';

/** The app home: where a chat with no conversation yet lives (never the bare site root). */
const HOME = '/app';

/**
 * The pages that show above the chat (AgentHub/hubOverlays PAGES_ABOVE_OVERLAYS,
 * plus one app). A chat that opens or clears behind one of them (a stored
 * start agent, a failed send) must not replace that page's address with a
 * chat one; leaving such a page navigates first, so the chat then owns it.
 */
const PAGES_OVER_CHAT = new Set(['cowork', 'documents', 'meetings', 'apps', 'appRun', 'forms', 'formView']);
const onChatAddress = () => !PAGES_OVER_CHAT.has(pageFromPath(window.location.pathname));

const isDirectChatPath = (path: string) => path.startsWith('/d/') || path.startsWith('/app/d/');

/** /a/:agent/:conversation for an agent chat; the app home for no agent (unless a direct chat owns the URL). */
export function updateAgentUrl(agentId: string | null, conversationId: string | null): void {
    if (!onChatAddress()) return;
    if (!agentId) {
        // Don't reset URL if in direct chat mode (handled by updateDirectChatUrl)
        if (!isDirectChatPath(window.location.pathname)) {
            window.history.replaceState({}, '', HOME);
        }
        return;
    }
    const shortAgent = agentId.substring(0, 8);
    const path = conversationId
        ? `/a/${shortAgent}/${conversationId.substring(0, 8)}`
        : `/a/${shortAgent}`;
    window.history.replaceState({}, '', path);
}

/** /d/:conversation for a direct chat; the app home for none. */
export function updateDirectChatUrl(convId: string | null): void {
    if (!onChatAddress()) return;
    if (!convId) {
        window.history.replaceState({}, '', HOME);
        return;
    }
    window.history.replaceState({}, '', `/d/${convId.substring(0, 8)}`);
}

/**
 * Admin Theme Studio preview: when the iframe URL contains ?themePreview=1 it
 * may carry hints - `overlay=search` opens the search overlay, `sidebar=collapsed`
 * folds the conversation rail so a Settings/Studio preview reads cleaner
 * without the chat list dominating.
 */
export function themePreviewHints(): { openSearch: boolean; collapseSidebar: boolean } {
    try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('themePreview') !== '1') return { openSearch: false, collapseSidebar: false };
        return { openSearch: params.get('overlay') === 'search', collapseSidebar: params.get('sidebar') === 'collapsed' };
    } catch {
        return { openSearch: false, collapseSidebar: false };
    }
}
