/**
 * Deleting a document for good, the counterpart of a notebook's
 * (routes/studioDocuments/notebooks.js): its owner's act only, and only from
 * the archive. The row goes first, with its versions (one statement that checks
 * the owner and the archive again); what hangs off it elsewhere goes after,
 * each step on its own, so a failure there never brings the document back.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type DeleteOutcome = 'deleted' | 'not_found' | 'not_archived';

export interface DocumentDeleteDeps {
    store: {
        ownDocumentState: (id: string, userId: string) => Promise<{ archived: boolean; sheetTables: string[]; docType?: string } | null>;
        removeArchivedDocument: (id: string, userId: string) => Promise<boolean>;
    };
    /** Refuses a template a Solution stage manages. */
    assertUnmanaged: (id: string) => Promise<unknown>;
    /** Comments, co-editing state and task links (core/projectContent/itemLifecycle). */
    itemDeleted: (kind: string, id: string) => Promise<unknown>;
    dropSuggestions: (id: string) => Promise<unknown>;
    dropSheetTable: (ownerId: string, tableId: string) => Promise<unknown>;
    /** The bytes of every version of a library file (stores/document/libraryFileObjects.mts). */
    dropFileBytes: (ownerId: string, documentId: string) => Promise<unknown>;
    log: { info: (text: string) => void; warn: (text: string) => void };
}

const realDeps = (): DocumentDeleteDeps => ({
    store: nodeRequire('../stores/documentStore') as DocumentDeleteDeps['store'],
    assertUnmanaged: (id) => nodeRequire('../stores/document/solutionTemplates').assertTemplateWrite(id, ['archived']),
    itemDeleted: (kind, id) => nodeRequire('../core/projectContent/itemLifecycle').deleted(kind, id),
    dropSuggestions: (id) => nodeRequire('../stores/documentSuggestionStore').deleteForTarget('document', id),
    dropSheetTable: (ownerId, tableId) => nodeRequire('../core/documents/sheetCells').dropSheetTable(ownerId, tableId),
    dropFileBytes: (ownerId, documentId) => nodeRequire('../stores/document/libraryFileObjects.mts').removeFileObjects(ownerId, documentId),
    log: nodeRequire('../telemetry/log') as DocumentDeleteDeps['log'],
});

export async function deleteDocumentForGood(documentId: string, userId: string, deps: DocumentDeleteDeps = realDeps()): Promise<DeleteOutcome> {
    const state = await deps.store.ownDocumentState(documentId, userId);
    if (!state) return 'not_found';
    if (!state.archived) return 'not_archived';
    await deps.assertUnmanaged(documentId);
    if (!await deps.store.removeArchivedDocument(documentId, userId)) return 'not_found';
    const step = async (what: string, run: () => Promise<unknown>) => {
        try { await run(); } catch (err) { deps.log.warn(`[Documents] ${what} of deleted document ${documentId} failed: ${(err as Error).message}`); }
    };
    await step('clearing the project state', () => deps.itemDeleted('document', documentId));
    await step('dropping the suggestions', () => deps.dropSuggestions(documentId));
    for (const table of state.sheetTables) await step('dropping a cell table', () => deps.dropSheetTable(userId, table));
    if (state.docType === 'file') await step('removing the file\'s bytes', () => deps.dropFileBytes(userId, documentId));
    deps.log.info(`[Documents] document ${documentId} deleted for good (${state.sheetTables.length} cell tables)`);
    return 'deleted';
}
