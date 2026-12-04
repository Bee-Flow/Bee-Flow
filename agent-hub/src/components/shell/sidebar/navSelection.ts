/**
 * Which sidebar place is the selected one (proposal 4.1). Only places can be
 * selected, never an action: "New chat" is a button and is never lit. The
 * selection follows the HOME of what the main column shows: anything that
 * lives in a project selects Projects; a private chat selects nothing (it is lit in the sidebar's chat list).
 * Settings selects nothing. What is behind More lights More or its own row (authedApp/morePlaces moreLit).
 *
 * Decided by what the main column shows, not by a list of pages that switch
 * a row off: such a list misses every page added later, which then has two
 * rows lit at once.
 */
import { isMyTasksPath } from '@/utils/projectRoutes';

export type Place = 'projects' | 'tasks' | 'documents' | 'meetings' | 'cowork' | 'agents';

export interface NavSelectionInput {
    currentPage: string;
    showMarketplace?: boolean;
    showSettings?: boolean;
    showSkillsPanel?: boolean;
    showAgentDesigner?: boolean;
    directChatMode?: boolean;
    selectedAgent?: { id: string } | null;
    currentConversation?: { id: string | null } | null;
    currentDirectConversation?: { id: string | null } | null;
    /** The project the chat on screen belongs to (its chat context). */
    activeProject?: { id: string } | null;
    /** The address on screen: Tasks and Projects are one page, told apart by it. */
    pathname?: string | null;
}

/** The chat (a new one, a direct chat or an agent chat) holds the main column, with no page or panel over it. */
export function chatSurfaceActive(p: NavSelectionInput): boolean {
    return p.currentPage === 'agents'
        && !p.showMarketplace && !p.showSettings && !p.showSkillsPanel && !p.showAgentDesigner;
}

/** A conversation is open on the chat surface (not the empty home of a new chat). */
function chatIsOpen(p: NavSelectionInput): boolean {
    if (p.directChatMode && !p.selectedAgent) return !!p.currentDirectConversation?.id;
    return !!(p.currentConversation?.id || p.currentDirectConversation?.id);
}

/** Meetings is a place, so it is selected by its page like Documents (and drawn above the Agents page). */
const PAGE_PLACES: Readonly<Record<string, Place>> = {
    projects: 'projects',
    documents: 'documents',
    meetings: 'meetings',
    cowork: 'cowork',
};

/** The pages of More: drawn above the Agents page too, so it must not stay lit under one. */
const ABOVE_OVERLAYS: ReadonlySet<string> = new Set(['toolbox', 'apps', 'forms', 'formView', 'webpages']);

/** The one selected place, or null (the home of a new chat, Settings, Studio, a place behind More, Approvals). */
export function selectedPlace(p: NavSelectionInput): Place | null {
    if (p.showSettings) return null;
    // The page on screen wins: Documents opened after the Agents page leaves the marketplace flag set
    // underneath (pages are drawn above the overlays), and Agents must not stay lit.
    // Projects is the exception: the Agents page is drawn above it and its address does not change the page.
    if (p.currentPage === 'projects' && isMyTasksPath(p.pathname) && !p.showMarketplace) return 'tasks';
    const onPage = PAGE_PLACES[p.currentPage];
    if (onPage && !(p.showMarketplace && p.currentPage === 'projects')) return onPage;
    if (p.showMarketplace && !ABOVE_OVERLAYS.has(p.currentPage)) return 'agents';
    if (!chatSurfaceActive(p) || !chatIsOpen(p)) return null;
    return p.activeProject ? 'projects' : null;
}
