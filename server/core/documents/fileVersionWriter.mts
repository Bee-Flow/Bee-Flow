/**
 * Where a changed version of a chat's file goes: office_edit, the panel's Restore and undo_file_change all write
 * through here.
 *
 *   - A file of the person's own chat (an upload, a version the chat stored): a new copy under their own prefix
 *     (./officeFileVersions.mts storeVersion), as always.
 *   - A file of the Documents library (its key is a library key: ./libraryFileSource.mts): the next version of the
 *     library file itself, when the person may edit it, so there is one file with one version line, seen from
 *     Documents and from the chat alike. The library numbers it; a later change in the same turn is stored again
 *     under that number (`replaceVersion`).
 *   - A library file the person may only read: a copy in their own chat, and `copied: true`, so the answer can say
 *     that the file in Documents stayed as it was.
 */
import { libraryFileUrl } from '../../stores/document/libraryFileKeys.mts';
import { isLibraryFileKey, librarySeams, parseLibraryFileKey } from './libraryFileSource.mts';
import { storeVersion, type OfficeStorage } from './officeFileVersions.mts';

export interface FileVersionInput {
    userId: string;
    /** The name the version is shown under. */
    name: string;
    bytes: Buffer;
    format: string;
    /** The key of the version the change was made from. */
    sourceKey: string;
    conversationId: string | null;
    /** What made it. */
    by: 'edit' | 'restore';
    /** A restore: the version it brings back. */
    from?: number;
    /** This turn's library version of the file, stored again instead of a new one. */
    replaceVersion?: number | null;
    /** The chat's cap on versions (OFFICE_EDIT_MAX_VERSIONS). */
    maxVersions: number;
}

export interface WrittenVersion {
    key: string;
    url: string;
    /** Set when the version is the library file's own: its document and the number the library gave it. */
    library?: { documentId: string; version: number };
    /** A library file's name as it now reads in Documents (a new file is named by its first change): the chat shows that. */
    name?: string;
    /** The person may only read the library file: this is a copy in their own chat. */
    copied?: boolean;
}

/**
 * The sentences the model gets about a library file. They name no place of the app: the model copies a name it reads
 * here into its answer, and the person reads that place under its name in their own language.
 */
/** A reader's change was kept as a copy. */
export const COPIED_NOTE = 'The person may only read this file, so the change is kept as a copy in this chat; their file itself is unchanged. Say so in one line.';

/** undo_file_change could not take this turn's library version out again. */
export const stayedVersionNote = (version: number): string =>
    `Version ${version} stays: somebody changed the file since, or it could not be taken out. Say so in one line.`;

export async function writeFileVersion(input: FileVersionInput, storage: OfficeStorage): Promise<WrittenVersion> {
    const source = isLibraryFileKey(input.sourceKey) ? parseLibraryFileKey(input.sourceKey) : null;
    if (source) {
        const replace = input.replaceVersion && input.conversationId ? { version: input.replaceVersion, conversationId: input.conversationId } : null;
        const out = await librarySeams.files().addVersion(source.documentId, input.userId, {
            bytes: input.bytes, format: input.format, maxVersions: input.maxVersions, replace,
            meta: { by: input.by, ...(input.conversationId ? { conversationId: input.conversationId } : {}), name: input.name, ...(input.from ? { from: input.from } : {}) },
        });
        if (out.status === 'written' || out.status === 'replaced' || out.status === 'unchanged') {
            return { key: out.storageKey, url: libraryFileUrl(out.documentId, out.version), library: { documentId: out.documentId, version: out.version }, ...(out.name ? { name: out.name } : {}) };
        }
    }
    const stored = await storeVersion({ userId: input.userId, name: input.name, bytes: input.bytes, format: input.format }, storage);
    return source ? { ...stored, copied: true } : stored;
}

/** Take back this turn's library version of a file (undo_file_change); the version that is newest again, or null. */
export async function dropLibraryVersion(documentId: string, version: number, userId: string, conversationId: string | null): Promise<number | null> {
    if (!conversationId) return null;
    return librarySeams.files().dropVersion(documentId, userId, { version, conversationId });
}
