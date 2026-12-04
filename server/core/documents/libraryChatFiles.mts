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
 */
import { collectChatFiles, latestFiles, versionFileOf, type ChatFile } from './chatFiles.mts';
import { librarySeams, parseLibraryFileKey } from './libraryFileSource.mts';

export interface LibraryCurrent { version: number; storageKey: string; format: string }

/** The library file a chat file is a version of, or null. */
const documentOf = (file: ChatFile): string | null => parseLibraryFileKey(file.storageKey)?.documentId ?? null;

export async function currentLibraryVersions(messages: unknown, userId: string | null | undefined): Promise<Map<string, LibraryCurrent>> {
    const current = new Map<string, LibraryCurrent>();
    if (!userId) return current;
    const documents = new Set(collectChatFiles(messages, userId).map(documentOf).filter((id): id is string => !!id));
    for (const documentId of documents) {
        const view = await librarySeams.files().getFile(documentId, userId).catch(() => null);
        const newest = view?.versions[view.versions.length - 1];
        if (newest) current.set(documentId, { version: newest.version, storageKey: newest.storageKey, format: newest.format });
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
