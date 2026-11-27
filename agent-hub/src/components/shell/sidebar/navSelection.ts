/**
 * Which sidebar row is the selected one. Exactly one place is selected at a
 * time: the page in the main column (Cowork, Documents, Meetings, Agents, the
 * project list), or, while the chat holds the main column, either the open
 * chat's row or "New chat" for a chat that has not started. Settings is not a
 * place in the sidebar, so on Settings nothing is selected.
 *
 * Decided by what the main column shows, not by a list of pages that switch
 * "New chat" off: such a list misses every page added later, which then has
 * two rows lit at once.
 */
export interface NavSelectionInput {
    currentPage: string;
    showMarketplace?: boolean;
    showSettings?: boolean;
    showSkillsPanel?: boolean;
    showAgentDesigner?: boolean;
    directChatMode?: boolean;
    selectedAgent?: { id: string } | null;
    currentDirectConversation?: { id: string | null } | null;
}

/** The chat (a new one, a direct chat or an agent chat) holds the main column, with no page or panel over it. */
export function chatSurfaceActive(p: NavSelectionInput): boolean {
    return p.currentPage === 'agents'
        && !p.showMarketplace && !p.showSettings && !p.showSkillsPanel && !p.showAgentDesigner;
}

/** "New chat" is the selected row: on the chat surface, in a direct chat that has no conversation yet. */
export function newChatSelected(p: NavSelectionInput): boolean {
    return chatSurfaceActive(p) && !!p.directChatMode && !p.selectedAgent && !p.currentDirectConversation?.id;
}

/** On the project list the "All projects" row is the selected one; inside a project, that project's row. */
export function projectsRowSelection(currentPage: string, activeProjectId: string | null | undefined): { allProjects: boolean; projectId: string | null } {
    if (currentPage !== 'projects') return { allProjects: false, projectId: null };
    return activeProjectId ? { allProjects: false, projectId: activeProjectId } : { allProjects: true, projectId: null };
}
