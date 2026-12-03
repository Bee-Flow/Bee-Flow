/**
 * Deleting a conversation also deletes what its files left in object storage that nothing else holds:
 *
 *   - the versions the chat stored of a file (office_edit, a Restore in the panel: cards with `source: 'office_edit'`
 *     whose key sits under the person's own `users/<id>/documents/`);
 *   - the converted previews of every file of the conversation (core/documents/preview/previewCleanup.mts), found by
 *     the hash of their bytes the cards and kept uploads carry.
 *
 * A file the person saved to Documents was copied there (usecases/files/libraryFileChat.mts) and stays; a library
 * file the chat worked on is the library's and is never touched here. The messages are read before the conversation
 * goes (with the request's key); the objects go after, each on its own, so a storage hiccup never brings the
 * conversation back.
 */
import { createRequire } from 'node:module';
import { isLibraryFileKey } from '../../core/documents/libraryFileSource.mts';
import { removePreviewsOf, type PreviewCleanupStorage } from '../../core/documents/preview/previewCleanup.mts';

const nodeRequire = createRequire(import.meta.url);

type Card = { source?: unknown; officeOf?: { storageKey?: unknown; packageHash?: unknown } | null };
type Message = { files?: unknown; attachments?: unknown };

export interface ConversationCleanupDeps {
    readMessages(conversationId: string, userId: string): Promise<unknown[] | null>;
    deleteConversation(conversationId: string, userId: string): Promise<boolean>;
    storage: PreviewCleanupStorage;
    log: { info(text: string): void; warn(text: string): void };
}

const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

const listOf = <T,>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);

/** A card's own version under the person's `documents/` (never a library file's), or null. */
function ownVersionKey(card: Card, ownVersions: string): string | null {
    const fileKey = card?.officeOf?.storageKey;
    if (card?.source !== 'office_edit' || !isString(fileKey) || !fileKey.startsWith(ownVersions) || isLibraryFileKey(fileKey)) return null;
    return fileKey;
}

/** The version objects and the byte hashes a conversation's messages name. */
export function chatObjectsOf(messages: readonly unknown[], userId: string): { versionKeys: string[]; hashes: string[] } {
    const versionKeys = new Set<string>();
    const hashes = new Set<string>();
    const ownVersions = `users/${userId}/documents/`;
    for (const raw of messages) {
        const msg = (raw && typeof raw === 'object' ? raw : {}) as Message;
        for (const card of listOf<Card>(msg.files)) {
            const own = ownVersionKey(card, ownVersions);
            if (own) versionKeys.add(own);
            const hash = card?.officeOf?.packageHash;
            if (isString(hash)) hashes.add(hash);
        }
        for (const att of listOf<{ packageHash?: unknown }>(msg.attachments)) if (isString(att?.packageHash)) hashes.add(att.packageHash);
    }
    return { versionKeys: [...versionKeys], hashes: [...hashes] };
}

/** Delete a conversation (the owner's) and what its files left behind; false when the caller may not delete it. */
export async function deleteConversationWithFiles(input: { conversationId: string; userId: string }, deps: ConversationCleanupDeps): Promise<boolean> {
    const messages = await deps.readMessages(input.conversationId, input.userId).catch(() => null);
    if (!await deps.deleteConversation(input.conversationId, input.userId)) return false;
    const { versionKeys, hashes } = chatObjectsOf(messages ?? [], input.userId);
    let gone = 0;
    for (const versionKey of versionKeys) await deps.storage.deleteFile(versionKey).then(() => { gone += 1; }, () => undefined);
    const previews = await removePreviewsOf(input.userId, hashes, deps.storage).catch(() => 0);
    if (gone || previews) deps.log.info(`[Conversations] removed ${gone} file versions and ${previews} previews of a deleted conversation`);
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
