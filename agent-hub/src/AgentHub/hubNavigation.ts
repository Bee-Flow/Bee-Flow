import type { Project } from '../api/queries/projects';
import { toast } from '../components/shared/Toast';
import { AGENTS_OVERLAY_PATH } from './hubUrl';

type Translate = (key: string, fallback?: string) => string;
type Fn = (...args: any[]) => any;

interface AgentLike { id: string; [key: string]: any }
/** A sidebar row: an agent conversation, a direct one, or an "All chats" row. */
interface ConversationRow {
    id: string;
    agent_id?: string | null;
    project_id?: string | null;
    projectId?: string | null;
    _source?: string;
    [key: string]: any;
}
interface ProjectThreadTarget { id: string; type: string; agentId?: string | null }

export interface HubNavigationDeps {
    t: Translate;
    agents: AgentLike[];
    selectedAgent: AgentLike | null;
    isMobile: boolean;
    setActiveProject: (project: Project | null) => void;
    setSidebarOpen: (open: boolean) => void;
    closeAllOverlays: (options?: { keepPage?: boolean }) => void;
    closeProjects: () => void;
    goToProject: (projectId: string | null, tab?: string | null, sub?: string | null) => void;
    handleSelectAgent: Fn;
    handleDirectChat: Fn;
    handleSelectDirectConversation: Fn;
    selectConversation: Fn;
}

/**
 * The chat context that follows a project: which project a page is showing,
 * adopting a conversation's own filing, opening a shared thread, and the
 * sidebar's project entries.
 */
function createProjectNavigation({
    t, agents, setActiveProject, closeAllOverlays, closeProjects, goToProject,
    handleSelectAgent, handleDirectChat, handleSelectDirectConversation, selectConversation,
}: HubNavigationDeps) {
    // Opening a shared thread leaves the project page and lands in the chat
    // itself, with the project as the chat context so its instructions and
    // knowledge apply to whatever the member replies.
    const openProjectThread = (thread: ProjectThreadTarget) => {
        const agent = thread.type === 'agent' ? agents.find(a => a.id === thread.agentId) : null;
        if (thread.type === 'agent' && !agent) {
            toast.error(t('sidebar.project_thread_agent_unavailable', 'This chat belongs to an agent you cannot open.'));
            return;
        }
        closeProjects();
        if (agent) {
            selectConversation(agent.id, thread.id, { agent });
            return;
        }
        handleSelectDirectConversation({ id: thread.id });
    };

    // Pill in the chat header → back to the project's home.
    const openActiveProject = (project: { id: string }) => {
        closeAllOverlays();
        goToProject(project.id);
    };

    const onOpenProject = (p: Project) => {
        // Opening a project also makes it the chat context: the
        // chats started from here on belong to it.
        closeAllOverlays();
        setActiveProject(p);
        goToProject(p.id);
    };

    const onNewChatInProject = (p: Project) => {
        closeProjects();
        handleDirectChat();
        // After handleDirectChat, which clears the context.
        setActiveProject(p);
    };

    const onCreateProject = () => {
        // BFSF-267: these hand-rolled subset closes missed overlays
        // (and Studio/AgentWizard/Notebooks) — route through the
        // single source of truth, then navigate.
        closeAllOverlays();
        goToProject('');
    };

    const onBrowseProjects = () => {
        // The list had no way in at all: it only rendered after the
        // detail view was closed, and nothing opened it directly.
        closeAllOverlays();
        goToProject(null);
    };

    return {
        openProjectThread, openActiveProject,
        onOpenProject, onNewChatInProject, onCreateProject, onBrowseProjects,
    };
}

/** The sidebar's conversation rows: per agent, direct, and "All chats". */
function createConversationNavigation({
    selectedAgent, isMobile, setSidebarOpen, closeAllOverlays,
    handleSelectDirectConversation, selectConversation,
}: HubNavigationDeps) {
    const leaveOverlay = () => {
        // Closing the Agents overlay on its own runs history.back(). Leave it
        // in place until the successful pick has written its destination.
        if (window.location.pathname === AGENTS_OVERLAY_PATH) return { onSelected: () => closeAllOverlays() };
        closeAllOverlays();
        return undefined;
    };
    const onSelectConversation = (conv: ConversationRow) => {
        const agentId = conv.agent_id || selectedAgent?.id;
        if (agentId) selectConversation(agentId, conv.id, leaveOverlay());
        if (isMobile) setSidebarOpen(false);
    };

    const onSelectDirectConversation = (conv: ConversationRow) => {
        handleSelectDirectConversation(conv, leaveOverlay());
        if (isMobile) setSidebarOpen(false);
    };

    const onSelectAllChatsConversation = (conv: ConversationRow) => {
        if (conv._source === 'direct') onSelectDirectConversation(conv);
        else onSelectConversation(conv);
    };

    return { onSelectConversation, onSelectDirectConversation, onSelectAllChatsConversation };
}

/**
 * The hub's navigation closures: the chat context that follows a conversation
 * or project, and the sidebar's select/open handlers. Plain closures, no
 * hooks, rebuilt every render from that render's state — moved verbatim out
 * of AgentHub.jsx.
 */
export function createHubNavigation(deps: HubNavigationDeps) {
    return { ...createProjectNavigation(deps), ...createConversationNavigation(deps) };
}
