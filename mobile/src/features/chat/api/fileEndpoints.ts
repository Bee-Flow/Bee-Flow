/**
 * The calls a chat's files make: restoring an older version as the newest
 * (`POST /api/file-previews/restore`, usecases/files/restoreFileVersion.mts) and
 * keeping a file of the chat in Documents
 * (`POST /api/studio-documents/files/from-chat`, routes/studioDocuments/libraryFiles.mts).
 * The PDF rendition is core/api/previewFile.ts.
 */

import { api } from '@/core/api/client';
import { field, shapeOf } from '@/core/api/contract';

const readRestored = shapeOf({ card: (raw: unknown) => (raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : null) });
const readSaved = shapeOf({
    alreadyInDocuments: field.bool(false),
    document: (raw: unknown) => {
        const id = raw !== null && typeof raw === 'object' ? (raw as { id?: unknown }).id : undefined;
        return typeof id === 'string' ? { id } : null;
    },
});

export interface RestoredVersion {
    /** The file card of the new newest version (the chat's row carries it too). */
    card: Record<string, unknown> | null;
}

/** Store the version at `storageKey` again as the newest; the server puts it in the chat. */
export async function restoreFileVersion(storageKey: string, conversationId: string): Promise<RestoredVersion> {
    return readRestored(await api.post<unknown>('/api/file-previews/restore', { file: storageKey, conversationId }));
}

export interface SavedChatFile {
    /** The file was in Documents already: the chat's newer versions were added to it. */
    alreadyInDocuments: boolean;
    documentId: string | null;
}

/** Keep every version of a chat file in Documents (in the chat's project when `projectId` is given). */
export async function saveChatFile(input: { conversationId: string; name: string; projectId?: string | null }): Promise<SavedChatFile> {
    const { projectId, ...rest } = input;
    const saved = readSaved(await api.post<unknown>('/api/studio-documents/files/from-chat', { ...rest, ...(projectId ? { projectId } : {}) }));
    return { alreadyInDocuments: saved.alreadyInDocuments, documentId: saved.document?.id ?? null };
}
