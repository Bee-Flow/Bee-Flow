// Browser-URL sync for the hub: the address mirrors the screen (the Agents
// overlay, the selected agent and conversation, a direct chat). Uses the first
// 8 characters of ids for short URLs.
//
// A move to another screen is a new history entry, so the browser's Back
// returns to the screen before it (useHubHistory restores that screen). Only a
// rewrite of the same screen replaces the entry: a new chat that just got its
// conversation id, the start-up putting the stored agent in the address, an
// old-style address (/a/…, /d/…, /) written in its /app form, or the bare /app
// the shell left behind when it closed a page (Settings, Studio) for the hub.
import { pageFromPath } from '../authedApp/appRoutes';

/**
 * The pages that show above the chat (AgentHub/hubOverlays PAGES_ABOVE_OVERLAYS,
 * plus one app, Settings with the Learning Center and Help in it, and Studio). A chat that opens or clears behind one of them (a stored
 * start agent, a failed send) must not replace that page's address with a
 * chat one; leaving such a page navigates first, so the chat then owns it.
 */
const PAGES_OVER_CHAT = new Set(['search', 'cowork', 'documents', 'meetings', 'apps', 'appRun', 'forms', 'formView', 'toolbox', 'webpages', 'notFound', 'settings', 'studio']);
const onChatAddress = (): boolean => !PAGES_OVER_CHAT.has(pageFromPath(window.location.pathname));

/** The hub with nothing chosen: the composer of a new direct chat. */
export const HUB_HOME_PATH = '/app';
/** The Agents overlay (all agents a member may use). */
export const AGENTS_OVERLAY_PATH = '/app/agents';

export interface HubUrlOptions {
    /** Rewrite the current entry: the same screen, not a new one. */
    replace?: boolean;
}

/** History state of the entries the hub writes; `home: 'direct'` marks the composer of a new direct chat at /app. */
interface HubHistoryState { hub: true; home?: 'direct' }
const HUB_STATE: HubHistoryState = { hub: true };
const DIRECT_HOME_STATE: HubHistoryState = { hub: true, home: 'direct' };

/** Open the composer of a new direct chat from anywhere in the app, as Back and Forward would (useHubHistory). */
export function openNewDirectChat(): void {
    window.history.pushState(DIRECT_HOME_STATE, '', HUB_HOME_PATH);
    window.dispatchEvent(new PopStateEvent('popstate', { state: DIRECT_HOME_STATE }));
}

/** Was this /app entry the composer of a new direct chat (and not the hub with nothing chosen)? */
export function isDirectHomeEntry(state: unknown): boolean {
    return !!state && typeof state === 'object' && (state as { home?: unknown }).home === 'direct';
}

const short = (id: string): string => id.substring(0, 8);

/** The /app form of a hub address with short ids; any other address as it is. */
export function canonicalHubPath(pathname: string): string {
    if (pathname === '' || pathname === '/') return HUB_HOME_PATH;
    const parts = pathname.split('/').filter(Boolean);
    const offset = parts[0] === 'app' ? 1 : 0;
    const kind = parts[offset];
    const id = parts[offset + 1];
    if (!id) return pathname;
    if (kind === 'd') return `/app/d/${short(id)}`;
    if (kind === 'a' || kind === 'agent') {
        const conversation = parts[offset + 2];
        return conversation ? `/app/a/${short(id)}/${short(conversation)}` : `/app/a/${short(id)}`;
    }
    return pathname;
}

/** The shell's own /app (a page closed for the hub, or Home): the hub's first choice refines it. */
function isShellHome(pathname: string): boolean {
    const state = window.history.state as { page?: unknown } | null;
    return pathname === HUB_HOME_PATH && !!state && state.page === 'agents';
}

function writeHubPath(path: string, { replace = false }: HubUrlOptions = {}, state: HubHistoryState = HUB_STATE): void {
    const current = window.location.pathname;
    if (current === path) return;
    if (replace || canonicalHubPath(current) === path || isShellHome(current)) {
        window.history.replaceState(state, '', path);
    } else {
        window.history.pushState(state, '', path);
    }
}

/** Is this a direct chat's address (/app/d/…, legacy /d/…)? */
function isDirectChatPath(pathname: string): boolean {
    return pathname.startsWith('/d/') || pathname.startsWith('/app/d/');
}

/** /app/a/:agent/:conversation for an agent chat; /app for no agent (unless a direct chat owns the URL). */
export function updateAgentUrl(agentId: string | null, conversationId: string | null, options: HubUrlOptions = {}): void {
    if (!onChatAddress()) return;
    if (!agentId) {
        // Don't reset URL if in direct chat mode (handled by updateDirectChatUrl)
        if (!isDirectChatPath(window.location.pathname)) writeHubPath(HUB_HOME_PATH, options);
        return;
    }
    writeHubPath(conversationId ? `/app/a/${short(agentId)}/${short(conversationId)}` : `/app/a/${short(agentId)}`, options);
}

/** /app/d/:conversation for a direct chat; /app for none. */
export function updateDirectChatUrl(convId: string | null, options: HubUrlOptions = {}): void {
    if (!onChatAddress()) return;
    if (convId) writeHubPath(`/app/d/${short(convId)}`, options);
    else writeHubPath(HUB_HOME_PATH, options, DIRECT_HOME_STATE);
}

/** Does the address name this agent (its chat, with or without a conversation)? */
export function urlNamesAgent(pathname: string, agentId: string): boolean {
    const canonical = canonicalHubPath(pathname);
    return canonical === `/app/a/${short(agentId)}` || canonical.startsWith(`/app/a/${short(agentId)}/`);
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
