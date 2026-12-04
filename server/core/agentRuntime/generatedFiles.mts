/**
 * The files a turn's tools built, as the cards under the reply.
 *
 * A tool that builds the same file once more in the same turn (the same tool and the same file name: a deck made
 * again with one slide less) replaces its earlier card, so the person sees the one that counts and never two files
 * to choose between. The earlier file's copy in the library is archived with it (it can be brought back there).
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface GeneratedFile { name?: string; source?: string; url?: string; documentId?: string; drops?: unknown; [key: string]: unknown }

/** Add a built file to the turn's list. Answers the earlier card it replaces, or null. A card with `drops` takes the place of the card at that address (undo_file_change). */
export function addGeneratedFile(files: GeneratedFile[], file: GeneratedFile): GeneratedFile | null {
    const dropped = typeof file.drops === 'string' ? files.findIndex((f) => f.url === file.drops) : -1;
    const at = dropped >= 0 ? dropped : file.name && file.source ? files.findIndex((f) => f.source === file.source && f.name === file.name) : -1;
    if (at < 0) {
        files.push(file);
        return null;
    }
    const [replaced] = files.splice(at, 1);
    files.push(file);
    return replaced ?? null;
}

/** Archive a library document of this person (stores/documentStore.js deleteDocument archives, it can be brought back). */
export type ArchiveDocument = (documentId: string, userId: string) => Promise<unknown>;

const archiveInLibrary: ArchiveDocument = (documentId, userId) => (nodeRequire('../../stores/documentStore') as { deleteDocument: ArchiveDocument }).deleteDocument(documentId, userId);

const laterFileRecords = () => (nodeRequire('../../stores/agent/conversationFiles.mts') as typeof import('../../stores/agent/conversationFiles.mts')).laterFileRecords;

/** The Documents file a card shows a version of (`officeOf.library`), or null for a card of a copy a tool built. */
function libraryDocumentOf(card: GeneratedFile): string | null {
    const officeOf = card.officeOf as { library?: { documentId?: unknown } } | null | undefined;
    const id = officeOf?.library?.documentId;
    return typeof id === 'string' && id ? id : null;
}

/**
 * Record a built file and tell the client: the `file` event carries `replaces` (the earlier card's address) when this
 * file takes an earlier one's place. The library copy of the replaced file is archived, never the one the new file
 * itself lives in, and never a Documents file the card only shows a version of (show_file, an office_edit version
 * of a library file, an undo); the replaced file's object is queued for the sweeper after a grace.
 */
export function recordGeneratedFile(
    files: GeneratedFile[], file: GeneratedFile, send: (event: string, data: Record<string, unknown>) => void,
    userId?: string | null, archive: ArchiveDocument = archiveInLibrary,
): void {
    const replaced = addGeneratedFile(files, file);
    send('file', replaced?.url ? { ...file, replaces: replaced.url } : file);
    if (!replaced || !userId) return;
    const { bestEffort } = nodeRequire('../../utils/bestEffort') as { bestEffort: (label: string, err: unknown) => void };
    // The replaced card's object is in no answer any more: the sweeper looks at it after a grace (stores/agent/conversationFiles.mts).
    if (replaced.url && replaced.url !== file.url) {
        Promise.resolve().then(() => laterFileRecords().queueReplaced(replaced.url, userId)).catch((e: unknown) => bestEffort('agentRuntime/generatedFiles:queueReplaced', e));
    }
    if (!replaced.documentId || replaced.documentId === file.documentId || libraryDocumentOf(replaced)) return;
    Promise.resolve().then(() => archive(replaced.documentId as string, userId)).catch((e: unknown) => bestEffort('agentRuntime/generatedFiles:archive', e));
}
