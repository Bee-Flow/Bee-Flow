import type { SidebarAgent, SidebarConversation } from '@/components/shell/sidebar/sidebarConversations';
import type { TranslateFn } from '@/hooks/useTranslation';
import { displayChatTitle } from '@/utils/chatTitle';

/** A chat as the Chats place lists it. */
export type ChatRow = SidebarConversation & { title?: string | null; shared_scope?: string | null; labels_json?: string | null };

export type Scope = 'all' | 'private' | 'projects';

/** The agent filter: every chat, the chats with Bee, or one agent's id. */
export const ALL_AGENTS = 'all';
export const BEE = 'bee';

/** Who a chat is with: BEE for a chat with Bee, else the agent's id. */
export function chatPartner(chat: ChatRow): string {
    return chat._source === 'direct' || !chat.agent_id ? BEE : chat.agent_id;
}

/** The agent's name, from the catalogue or the name the chat row carries. */
export function agentNameOf(chat: ChatRow, agents: readonly SidebarAgent[]): string | null {
    if (chatPartner(chat) === BEE) return null;
    return agents.find(a => a.id === chat.agent_id)?.name || (chat.agent_name as string | undefined) || null;
}

export interface ChatFilter {
    text: string;
    scope: Scope;
    /** ALL_AGENTS, BEE or an agent id. */
    agent: string;
}

/** The chats that match the filter text (title or agent name), the scope and the agent. */
export function filterChats(chats: readonly ChatRow[], filter: ChatFilter, agents: readonly SidebarAgent[], t: TranslateFn): ChatRow[] {
    const needle = filter.text.trim().toLocaleLowerCase();
    return chats.filter((c) => {
        if (filter.scope === 'private' && c.project_id) return false;
        if (filter.scope === 'projects' && !c.project_id) return false;
        if (filter.agent !== ALL_AGENTS && chatPartner(c) !== filter.agent) return false;
        if (!needle) return true;
        const haystack = [displayChatTitle(c.title, t), agentNameOf(c, agents) ?? ''].join(' ').toLocaleLowerCase();
        return haystack.includes(needle);
    });
}

export interface AgentOption {
    value: string;
    label: string;
}

/**
 * The agent filter's choices: all chats, Bee, then every agent this person
 * has chats with (by name), plus the one the address names even before its
 * chats have loaded, so a link from an agent chat never shows an empty select.
 */
export function agentOptions(chats: readonly ChatRow[], agents: readonly SidebarAgent[], selected: string, t: TranslateFn): AgentOption[] {
    const named = new Map<string, string>();
    for (const c of chats) {
        const id = chatPartner(c);
        if (id !== BEE && !named.has(id)) named.set(id, agentNameOf(c, agents) || t('shell.chats.agent_unknown', 'Agent'));
    }
    if (selected !== ALL_AGENTS && selected !== BEE && !named.has(selected)) {
        named.set(selected, agents.find(a => a.id === selected)?.name || t('shell.chats.agent_unknown', 'Agent'));
    }
    const rest = [...named].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
    return [
        { value: ALL_AGENTS, label: t('shell.chats.agent_all', 'All agents') },
        { value: BEE, label: t('shell.chats.agent_bee', 'Bee') },
        ...rest,
    ];
}
