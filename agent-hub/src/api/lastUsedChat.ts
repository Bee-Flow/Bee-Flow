// The last chat a person opened, kept on the server (part of /ai/user-settings)
// so a new browser or device opens where they left off. The hub keeps its own
// copy in scopedStorage for instant reads; this is the cross-device copy.
import { apiFetch, apiRequest } from './typedRequest';

export interface LastUsedChat {
    mode: 'direct-chat' | 'agent';
    agentId: string | null;
}

/** A value from the server (or storage) as a last chat, or null. */
export function lastUsedChatOf(value: unknown): LastUsedChat | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as { mode?: unknown; agentId?: unknown };
    if (v.mode === 'direct-chat') return { mode: 'direct-chat', agentId: null };
    if (v.mode === 'agent') return { mode: 'agent', agentId: typeof v.agentId === 'string' && v.agentId ? v.agentId : null };
    return null;
}

/** The server's copy, or null when there is none or it cannot be read. */
export async function fetchLastUsedChat(): Promise<LastUsedChat | null> {
    try {
        const res = await apiFetch('GET /ai/user-settings');
        if (!res.ok) return null;
        const body = await res.json() as { lastUsedChat?: unknown } | null;
        return lastUsedChatOf(body?.lastUsedChat);
    } catch {
        return null;
    }
}

/** Store the last chat on the server. Best effort: a failure only means another device does not follow. */
export function saveLastUsedChat(chat: LastUsedChat): Promise<unknown> {
    return apiRequest('POST /ai/user-settings', { body: { lastUsedChat: chat } }).catch(() => null);
}
