/**
 * The current version of a Documents library file in a chat it was put into ("Ask Bee",
 * usecases/files/libraryFileChat.mts). A card in the chat names the version that was current when it was placed; the
 * file may have moved on since (a change from Documents or from another chat). A turn looks up the library's current
 * version once, through the document's read rule, and the chat's file tools and its list of files then open that one
 * by the file's name, as they open the latest version of an upload. An earlier version is still asked for by its
 * number.
 *
 *   currentLibraryVersions     the current version of every library file the conversation's cards name, for this
 *                              reader (a file they may no longer read, or whose key is not loaded, is left out)
 *   withCurrentLibraryVersions the conversation's files with those versions added as the latest of their name
 *
 * An edit or retry leaves stored answers out of the conversation. A version such an answer made (this person, in this
 * conversation, named only by the rows left out) is passed over while it is the newest: the turn starts again from the
 * version its kept history goes on from, so the change it makes again is in the file once. Passed over, not taken out:
 * the version stays in Documents, and a version anybody made on top of it ends the passing over.
 */
import { collectChatFiles, latestFiles, versionFileOf, type ChatFile } from './chatFiles.mts';
import { librarySeams, parseLibraryFileKey } from './libraryFileSource.mts';
import type { FileVersionView } from '../../stores/document/libraryFileReads.mts';

export interface LibraryCurrent { version: number; storageKey: string; format: string; retryHeadKey?: string; blank?: boolean }

/** The stored rows an edit or retry leaves out of its conversation (core/conversation/historyMerge.js rowsLeftOut). */
export interface LeftOutRows { conversationId: string | null | undefined; rows: unknown }

/** The library file a chat file is a version of, or null. */
const documentOf = (file: ChatFile): string | null => parseLibraryFileKey(file.storageKey)?.documentId ?? null;

/** The library versions the cards of `messages` name, per document. */
function namedVersions(messages: unknown, userId: string): Map<string, Set<number>> {
    const named = new Map<string, Set<number>>();
    for (const file of collectChatFiles(messages, userId)) {
        const key = parseLibraryFileKey(file.storageKey);
        if (!key) continue;
        const versions = named.get(key.documentId) ?? new Set<number>();
        versions.add(key.version);
        named.set(key.documentId, versions);
    }
    return named;
}

/** Per document, the versions only the left-out rows name: made by the answers the edit or retry takes back. */
function leftOutVersions(messages: unknown, leftOut: LeftOutRows | null | undefined, userId: string): Map<string, Set<number>> {
    if (!leftOut?.conversationId || !Array.isArray(leftOut.rows) || leftOut.rows.length === 0) return new Map();
    const kept = namedVersions(messages, userId);
    const out = namedVersions(leftOut.rows, userId);
    for (const [documentId, versions] of out) for (const v of kept.get(documentId) ?? []) versions.delete(v);
    return out;
}

/** The newest version, passing over the ones a left-out answer of this person in this conversation made. */
function currentOf(versions: readonly FileVersionView[], passOver: ReadonlySet<number> | undefined, userId: string, conversationId: string | null | undefined): FileVersionView | undefined {
    let at = versions.length - 1;
    while (at > 0 && passOver?.has(versions[at].version) && versions[at].createdBy === userId && versions[at].conversationId === conversationId) at -= 1;
    return versions[at];
}

export async function currentLibraryVersions(messages: unknown, userId: string | null | undefined, leftOut: LeftOutRows | null = null): Promise<Map<string, LibraryCurrent>> {
    const current = new Map<string, LibraryCurrent>();
    if (!userId) return current;
    const documents = new Set(collectChatFiles(messages, userId).map(documentOf).filter((id): id is string => !!id));
    const passOver = leftOutVersions(messages, leftOut, userId);
    for (const documentId of documents) {
        const view = await librarySeams.files().getFile(documentId, userId).catch(() => null);
        const newest = view ? currentOf(view.versions, passOver.get(documentId), userId, leftOut?.conversationId) : undefined;
        const head = view?.versions.at(-1);
        if (newest) current.set(documentId, {
            version: newest.version, storageKey: newest.storageKey, format: newest.format,
            ...(head && head !== newest ? { retryHeadKey: head.storageKey } : {}),
            ...(head === newest && newest.version === 1 && newest.by === 'blank' && newest.createdBy === userId ? { blank: true } : {}),
        });
    }
    return current;
}

/**
 * The files with the library's current version added after the latest file of each name that is an older version of
 * that library file. A name whose latest file is something else (a reader's own copy in this chat) stays as it is.
 */
export function withCurrentLibraryVersions(files: ChatFile[], current: ReadonlyMap<string, LibraryCurrent> | null | undefined, userId: string | null | undefined): ChatFile[] {
    if (!current || current.size === 0) return files;
    const out = [...files];
    for (const latest of latestFiles(files)) {
        const documentId = documentOf(latest);
        const now = documentId ? current.get(documentId) : undefined;
        if (!now || now.version <= (latest.version ?? 1)) continue;
        const next = versionFileOf({ name: latest.name, version: now.version, storageKey: now.storageKey, format: now.format }, out, userId);
        if (next) out.push(next);
    }
    return out;
}
