/**
 * Direct Chat: the stored conversation, read once per turn.
 *
 * Before the first token, three setup steps each read and decrypted the whole
 * conversation: the tool stack (the tool groups it had expanded), the history,
 * and the session-skill setup (the summary, the response chain, the step
 * state). Each read is a SELECT *, a key unwrap on `managed` and a decrypt of
 * every message, so the cost grew with the conversation. They now share one
 * read, without token restore: the model-facing history needs the tokens kept
 * (PII never re-leaks into its context), and the other two only read meta and
 * the message count.
 *
 * The loader serves only the conversation the turn was asked about. For any
 * other id it answers null, and the caller reads it itself.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type StoredConversation = Record<string, unknown> & { messages?: unknown[] };

interface ConversationStore {
    getDirectConversation(id: string, userId: string, options: Record<string, unknown>): Promise<StoredConversation | null>;
}

export type ConversationLoader = (id: string | null | undefined) => Promise<StoredConversation | null> | null;

export function createConversationLoader({ conversationId, userId, encryption, store }: {
    conversationId: string | null | undefined;
    userId: string;
    encryption: Record<string, unknown>;
    store?: ConversationStore;
}): ConversationLoader {
    let pending: Promise<StoredConversation | null> | null = null;
    return (id) => {
        if (!conversationId || id !== conversationId) return null;
        if (!pending) {
            const agentStore = store ?? (nodeRequire('../../../stores/agentStore') as ConversationStore);
            pending = agentStore.getDirectConversation(conversationId, userId, { restore: false, ...encryption });
        }
        return pending;
    };
}
