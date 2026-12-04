/**
 * Deleting a conversation also deletes the converted previews of its files (core/documents/preview/previewCleanup.mts),
 * found by the hash of their bytes the cards and kept uploads carry. The files themselves (uploads, built files, the
 * versions the chat stored) are not deleted here: the conversation delete queues them for the conversation file sweep
 * (stores/agent/conversationFiles.mts, jobs/conversationFileSweep.mts), which deletes an object only when nothing else
 * still refers to it.
 *
 * A file the person saved to Documents was copied to its own key there (usecases/files/libraryFileChat.mts), so the
 * chat's object may go; a library file the chat worked on lives under `users/<owner>/library/`, which the sweep never
 * queues, and its versions are a reference column of the sweep besides (stores/storage/deletionQueue.mts). The
 * messages are read before the conversation goes (with the request's key); the previews go after, best effort.
 */
import { createRequire } from 'node:module';
import { removePreviewsOf, type PreviewCleanupStorage } from '../../core/documents/preview/previewCleanup.mts';

const nodeRequire = createRequire(import.meta.url);

type Card = { officeOf?: { packageHash?: unknown } | null };
type Message = { files?: unknown; attachments?: unknown };

export interface ConversationCleanupDeps {
    readMessages(conversationId: string, userId: string): Promise<unknown[] | null>;
    deleteConversation(conversationId: string, userId: string): Promise<boolean>;
    storage: PreviewCleanupStorage;
    log: { info(text: string): void; warn(text: string): void };
}

const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

const listOf = <T,>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);

/** The byte hashes of the files a conversation's messages carry (their cards and kept uploads). */
export function fileHashesOf(messages: readonly unknown[]): string[] {
    const hashes = new Set<string>();
    for (const raw of messages) {
        const msg = (raw && typeof raw === 'object' ? raw : {}) as Message;
        for (const card of listOf<Card>(msg.files)) if (isString(card?.officeOf?.packageHash)) hashes.add(card.officeOf.packageHash);
        for (const att of listOf<{ packageHash?: unknown }>(msg.attachments)) if (isString(att?.packageHash)) hashes.add(att.packageHash);
    }
    return [...hashes];
}

/** Delete a conversation (the owner's) and the previews of its files; false when the caller may not delete it. */
export async function deleteConversationWithFiles(input: { conversationId: string; userId: string }, deps: ConversationCleanupDeps): Promise<boolean> {
    const messages = await deps.readMessages(input.conversationId, input.userId).catch(() => null);
    if (!await deps.deleteConversation(input.conversationId, input.userId)) return false;
    const previews = await removePreviewsOf(input.userId, fileHashesOf(messages ?? []), deps.storage).catch(() => 0);
    if (previews) deps.log.info(`[Conversations] removed ${previews} previews of a deleted conversation's files`);
    return true;
}

/** The real collaborators for the direct-chat delete route, read with the request's encryption key. */
export function directConversationCleanupDeps(encryptionKey: string | null): ConversationCleanupDeps {
    const agentStore = nodeRequire('../../stores/agentStore.js') as {
        getDirectConversation(id: string, userId: string, o: Record<string, unknown>): Promise<{ user_id?: string; messages?: unknown[] } | null>;
        deleteDirectConversation(id: string, userId: string): Promise<boolean>;
    };
    return {
        readMessages: async (id, userId) => {
            const conv = await agentStore.getDirectConversation(id, userId, { restore: false, encryptionKey });
            return conv && conv.user_id === userId && Array.isArray(conv.messages) ? conv.messages : null;
        },
        deleteConversation: (id, userId) => agentStore.deleteDirectConversation(id, userId),
        storage: nodeRequire('../../stores/storageStore.js') as PreviewCleanupStorage,
        log: nodeRequire('../../telemetry/log.js') as ConversationCleanupDeps['log'],
    };
}
