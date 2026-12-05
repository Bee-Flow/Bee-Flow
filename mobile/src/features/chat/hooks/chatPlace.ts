/**
 * Which conversation the chat on screen is, and the project it is in: what a
 * file card needs to open a file's versions and to offer "Save to Documents" (to
 * the project, for a project chat). Without a provider (an agent chat, a
 * notebook chat) a card offers neither.
 */

import { createContext, useContext, useMemo } from 'react';

export interface ChatPlace {
    conversationId: string;
    projectId: string | null;
}

export const ChatPlaceContext = createContext<ChatPlace | null>(null);

export const useChatPlace = (): ChatPlace | null => useContext(ChatPlaceContext);

/** The place of the chat on screen: none until it has an id on the server. */
export function useChatPlaceOf(conversationId: string | null | undefined, conversation: { project_id?: string | null } | null | undefined): ChatPlace | null {
    const projectId = conversation?.project_id ?? null;
    return useMemo(() => (conversationId ? { conversationId, projectId } : null), [conversationId, projectId]);
}
