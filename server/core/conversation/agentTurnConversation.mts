/**
 * agentTurnConversation.mts: which stored conversation an agent turn may continue.
 *
 * A turn names the conversation it continues by id (the `conversationId` of the
 * turn body, or the thread of a Cowork run). The turn continues it only when it
 * is a conversation of the same agent, and the caller is its owner or may read
 * the project thread it is shared into (stores/agent/conversationAccess.js;
 * whether a project member may also post there is decided by the shared-thread
 * lock, core/agentRuntime/sharedThread.js). An id that names no conversation
 * starts a new one, as before.
 *
 * Two callers: the turn route (routes/agents/chat.js), which answers a refused
 * id with the 404 of an unknown conversation before the stream opens, and the
 * turn setup (core/agentRuntime/chatStream/turnSetup.js), which applies the
 * same rule to every other way into a turn.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** `absent`: no such conversation; `allowed`: the turn continues it; `refused`: it does not. */
export type TurnConversationVerdict = 'absent' | 'allowed' | 'refused';

export interface TurnConversationDeps {
    /** The agent of the conversation, or null when there is none. */
    agentOf: (conversationId: string) => Promise<string | null>;
    /** The caller's access to it, or null when the caller may not read it. */
    access: (conversationId: string, userId: string) => Promise<object | null>;
}

interface ConversationAccessStore {
    agentOfConversation: (conversationId: string) => Promise<string | null>;
    resolveConversationAccess: (conversationId: string, viewerId: string, type: 'agent') => Promise<object | null>;
}

function storeDeps(): TurnConversationDeps {
    const store = nodeRequire('../../stores/agent/conversationAccess.js') as ConversationAccessStore;
    return {
        agentOf: (conversationId) => store.agentOfConversation(conversationId),
        access: (conversationId, userId) => store.resolveConversationAccess(conversationId, userId, 'agent'),
    };
}

/** The verdict for one turn: see the header. */
export async function agentTurnConversation(
    { conversationId, agentId, userId }: { conversationId: string; agentId: string; userId: string },
    deps: TurnConversationDeps = storeDeps(),
): Promise<TurnConversationVerdict> {
    const owningAgent = await deps.agentOf(conversationId);
    if (owningAgent === null) return 'absent';
    if (owningAgent !== String(agentId)) return 'refused';
    return (await deps.access(conversationId, userId)) ? 'allowed' : 'refused';
}

/** The answer to a refused id: the same 404 as an unknown conversation, so the two cannot be told apart. */
export function conversationNotFound(): Error {
    const { HttpError } = nodeRequire('../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
    return new HttpError(404, 'conversation_not_found', 'Conversation not found.');
}

/**
 * The route's check, before the stream opens: throws the 404 of `conversationNotFound`
 * when the turn may not continue the conversation it names. No id, nothing to check.
 */
export async function assertAgentTurnConversation(
    { conversationId, agentId, userId }: { conversationId: string | null | undefined; agentId: string; userId: string },
    deps?: TurnConversationDeps,
): Promise<void> {
    if (!conversationId) return;
    const verdict = await agentTurnConversation({ conversationId, agentId, userId }, deps);
    if (verdict === 'refused') throw conversationNotFound();
}
