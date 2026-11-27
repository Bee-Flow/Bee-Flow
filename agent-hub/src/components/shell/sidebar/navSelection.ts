/**
 * Which sidebar row is the selected one. Exactly one place is selected at a
 * time: the page in the main column (Cowork, Documents, Meetings, Agents, the
 * project list), or, while the chat holds the main column, either the open
 * chat's row or "New chat" for a chat that has not started. Settings is not a
 * place in the sidebar, so on Settings nothing is selected.
 *
 * It used to be a list of pages that switch "New chat" OFF, and every page
 * missing from that list (Projects, Settings, Templates, ...) left "New chat"
 * lit next to the page that was really open; the open chat's row stayed lit
 * on every page as well.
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
