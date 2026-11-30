/**
 * The sidebar's chat list: which conversations it shows, how they are grouped
 * by date, and how a row is opened, deleted and badged. Split out of
 * Sidebar.jsx without a change in behaviour.
 */
import { isImageAvatar, resolveAvatarSrc, DEFAULT_AGENT_EMOJI } from '@/utils/agentAvatar';

type Translate = (key: string, fallback?: string) => string;

/** One conversation row as the sidebar reads it. */
export interface SidebarConversation {
    id: string;
    agent_id?: string | null;
    agent_name?: string;
    project_id?: string | null;
    pinned?: boolean | number;
    updated_at?: string | null;
    created_at?: string | null;
    /** 'direct' for a direct chat in the all-chats timeline. */
    _source?: string;
    [key: string]: unknown;
}

export interface SidebarAgent {
    id: string;
    name?: string;
    avatar?: string;
    [key: string]: unknown;
}

export interface ConversationSource {
    chatHistoryMode: string;
    activeProject?: { id: string } | null;
    allAgentConversations: SidebarConversation[];
    directChatMode?: boolean;
    directConversations: SidebarConversation[];
    groupedConversations?: Array<[unknown, SidebarConversation[]]> | null;
}

/**
 * The conversations the list shows. Inside a project: only that project's
 * chats — that IS the point of selecting one.
 *
 * Outside a project, project chats used to be HIDDEN entirely. Combined with
 * Projects having no URL, a chat filed into a project became very easy to
 * lose: it was absent from every list the user could reach without first
 * remembering which project they had put it in. They are shown now, and
 * ConvRow renders a project chip so the filing is still visible.
 */
export function sidebarConversations(src: ConversationSource): SidebarConversation[] {
    const { activeProject } = src;
    const withinProject = (convs: SidebarConversation[]) => (activeProject
        ? convs.filter(c => c.project_id === activeProject.id)
        : convs);

    // "All Chats" mode — unified timeline from all agents + direct
    if (src.chatHistoryMode === 'all-chats') {
        return withinProject(src.allAgentConversations);
    }
    // Default: per-agent mode
    let convs: SidebarConversation[];
    if (src.directChatMode) convs = src.directConversations;
    else if (!src.groupedConversations) convs = [];
    else convs = src.groupedConversations.flatMap(([, c]) => c);
    return withinProject(convs);
}

/** What a delete handler answers: `false` when the conversation is still there, nothing when it cannot say. */
export type DeleteResult = Promise<boolean | void> | boolean | void;

export interface ConversationHandlers {
    chatHistoryMode: string;
    directChatMode?: boolean;
    currentConversation?: { id: string | null } | null;
    currentDirectConversation?: { id: string | null } | null;
    onSelectConversation: (c: SidebarConversation) => unknown;
    onSelectDirectConversation: (c: SidebarConversation) => unknown;
    onSelectAllChatsConversation?: ((c: SidebarConversation) => unknown) | null;
    onDeleteConversation: (id: string, agentId?: string | null) => DeleteResult;
    onDeleteDirectConversation?: ((id: string) => DeleteResult) | null;
}

/** Which row is open, and what opening and deleting one does in each mode. */
export function conversationActions(h: ConversationHandlers, onChatSurface = true) {
    const isAllChats = h.chatHistoryMode === 'all-chats';
    const convIsActive = (c: SidebarConversation) => {
        // A chat is the selected row only while it is what the main column shows (navSelection.ts).
        if (!onChatSurface) return false;
        if (isAllChats) {
            // In all-chats mode, check both agent and direct conversations
            return h.currentDirectConversation?.id === c.id || h.currentConversation?.id === c.id;
        }
        return h.directChatMode ? h.currentDirectConversation?.id === c.id : h.currentConversation?.id === c.id;
    };
    const selectConv = (c: SidebarConversation) => {
        if (isAllChats && h.onSelectAllChatsConversation) {
            h.onSelectAllChatsConversation(c);
            return undefined;
        }
        return h.directChatMode ? h.onSelectDirectConversation(c) : h.onSelectConversation(c);
    };
    // Resolves with what the handler answered: true when the conversation is gone.
    const deleteConv = (conv: SidebarConversation) => {
        if (isAllChats) {
            // In all-chats mode, route to the correct handler based on source
            if (conv._source === 'direct') {
                return h.onDeleteDirectConversation?.(conv.id);
            }
            return h.onDeleteConversation(conv.id, conv.agent_id);
        }
        return h.directChatMode ? h.onDeleteDirectConversation?.(conv.id) : h.onDeleteConversation(conv.id, conv.agent_id);
    };
    return { isAllChats, convIsActive, selectConv, deleteConv };
}

export type AgentBadge = { icon: string; name?: string } | { avatarUrl: string; name?: string };

/**
 * The agent chip a row wears in the all-chats timeline, or null for a chat
 * with Bee itself: most rows are those, and a grey speech-bubble disc on
 * every one of them told nothing and took a fifth of the title's width. Only
 * a chat with an agent wears that agent's face.
 */
export function agentBadgeFor(c: SidebarConversation, agents: SidebarAgent[]): AgentBadge | null {
    if (c._source === 'direct') return null;
    const a = agents.find(x => x.id === c.agent_id);
    if (!a) return { icon: DEFAULT_AGENT_EMOJI, name: c.agent_name || 'Agent' };
    return isImageAvatar(a.avatar)
        ? { avatarUrl: resolveAvatarSrc(a.avatar) as string, name: a.name }
        : { icon: a.avatar || DEFAULT_AGENT_EMOJI, name: a.name };
}
