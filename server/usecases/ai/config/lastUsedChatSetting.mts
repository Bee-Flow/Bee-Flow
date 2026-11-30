/**
 * The last chat a person opened (direct chat, or one agent), part of GET/POST
 * /ai/user-settings. Kept per person on the server, so a new browser or
 * device opens where the person left off instead of on an empty screen. With
 * nothing stored, the hub opens the direct chat.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { z } = nodeRequire('../../../utils/zod.js') as typeof import('../../../utils/zod.js');

const MODES = ['direct-chat', 'agent'] as const;
type Mode = typeof MODES[number];

export interface LastUsedChat { mode: Mode; agentId: string | null }

/** The schema field of POST /ai/user-settings. */
export const lastUsedChatField = {
    lastUsedChat: z.object({
        mode: z.enum(MODES, { error: () => "lastUsedChat.mode is 'direct-chat' or 'agent'." }),
        agentId: z.string().min(1).max(64).nullable().optional(),
    }).strict(),
};

/** The config key it is stored under. */
export const lastUsedChatKey = (userId: string) => `last_used_chat_user_${userId}`;

/** What is stored: an agent id only for an agent chat. */
export function lastUsedChatValue(input: { mode: Mode; agentId?: string | null }): LastUsedChat {
    return { mode: input.mode, agentId: input.mode === 'agent' ? input.agentId ?? null : null };
}

/** A stored value as a last chat, or null when there is none (or it is malformed). */
export function lastUsedChatOf(value: unknown): LastUsedChat | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as { mode?: unknown; agentId?: unknown };
    const mode = MODES.find((m) => m === v.mode);
    if (!mode) return null;
    return { mode, agentId: mode === 'agent' && typeof v.agentId === 'string' ? v.agentId : null };
}
