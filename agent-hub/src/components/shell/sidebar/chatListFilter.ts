/**
 * The filter at the top of the sidebar's chat list: a text (title or agent
 * name) and an agent. It is the one piece of state shared between the list and
 * "Chats with this agent" in an agent chat's menu, so it lives here as a tiny
 * store (useSyncExternalStore) instead of in the address: the old Chats page
 * kept it in /app/chats?agent=<id>, which now forwards to /app.
 */
import { useSyncExternalStore } from 'react';
import { ALL_AGENTS } from './chatFilters';

export interface ChatListFilter {
    text: string;
    /** ALL_AGENTS, 'bee' or an agent id. */
    agent: string;
}

let state: ChatListFilter = { text: '', agent: ALL_AGENTS };
const listeners = new Set<() => void>();

function set(next: ChatListFilter): void {
    state = next;
    listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => state;

export function useChatListFilter(): ChatListFilter {
    return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export const setChatListText = (text: string): void => set({ ...state, text });
export const setChatListAgent = (agent: string): void => set({ ...state, agent: agent || ALL_AGENTS });
export const resetChatListFilter = (): void => set({ text: '', agent: ALL_AGENTS });

/** The agent an old /app/chats?agent=<id> address named, or null. */
export function agentOfChatsAddress(search: string): string | null {
    return new URLSearchParams(search).get('agent') || null;
}

/** The old Chats address (/app/chats, with or without a query). */
export function isLegacyChatsAddress(address: string): boolean {
    const path = address.split('?')[0].replace(/\/+$/, '');
    return path === '/app/chats';
}

/** Applies what an old /app/chats?agent=<id> address asked for: the list's agent filter. `search` is its query string. */
export function applyLegacyChatsAddress(search: string): void {
    const agent = agentOfChatsAddress(search);
    if (agent) setChatListAgent(agent);
}
/** An old /app/chats?agent=<id> page load: its agent becomes the sidebar list's filter; any other address changes nothing. */
export function adoptLegacyChatsLocation(location: { pathname: string; search: string }): void {
    if (isLegacyChatsAddress(location.pathname)) applyLegacyChatsAddress(location.search);
}
export const getChatListFilter = (): ChatListFilter => state;
