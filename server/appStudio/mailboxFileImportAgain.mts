/**
 * "Import again": a file the import skipped (too large then, a limit since raised, a read that
 * failed, an import that stopped part-way) is fetched from the mailbox once more and imported
 * with the connector's CURRENT settings and limits. The log entry says where the attachment was
 * (stores/studioAppData/mailFileImports.mts); the entry is claimed first, so two clicks import it
 * once. The result is a new log entry; the old one keeps what happened then.
 *
 * It runs exactly the import a sync runs for a new file (mailboxFileImportRun.mts importOne):
 * the same guards, the same reader, the same writer, as the app owner. A passing mailbox failure
 * is reported on the new entry rather than retried: the person can press the button again.
 */

import { createRequire } from 'node:module';
import { IMPORT_FORMATS, type Candidate, type FileImportConfig, type ImportFormat, type ImportTable } from './mailboxFileImport.mts';
import { entryOf, importOne, recordLog, resolveIdentity, type FileResult, type ImportDeps } from './mailboxFileImportRun.mts';
import type { AttachmentRef } from '../stores/studioAppData/mailFileImports.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: ImportTable[]; connectors?: Obj[] };

export type AgainDeps = ImportDeps & {
    claimRetry?: (appId: string, connectorId: string, entryId: string) => Promise<{ file: string; ref: AttachmentRef } | null>;
};

function refusal(status: number, code: string, message: string): Error {
    return Object.assign(new Error(message), { status, code });
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function candidateOf(file: string, ref: AttachmentRef): Candidate {
    const format = (IMPORT_FORMATS as readonly string[]).includes(ref.format) ? ref.format as ImportFormat : null;
    if (!format) throw refusal(409, 'not_importable', 'This file is not one the import reads.');
    return { key: `${ref.messageId}:${file}:${ref.size}`, messageId: ref.messageId, attachmentId: ref.attachmentId, threadKey: ref.threadKey, name: file, format, size: ref.size };
}

/**
 * Import the attachment of a skipped log entry again. Answers the outcome of the new attempt
 * (`{ rows, counts }` or a problem). Refuses (409) an entry that is not a skipped file with a
 * known attachment, or that was already tried again.
 */
export async function importAgain(app: App, model: Model, connector: Obj, entryId: string, deps: AgainDeps): Promise<FileResult> {
    const fi = connector.fileImport;
    if (!isObject(fi)) throw refusal(400, 'no_file_import', 'This connector does not import files.');
    const table = (model.tables || []).find((t) => t && t.id === (fi as FileImportConfig).tableId) || null;
    if (!table) throw refusal(409, 'table_missing', 'The table the rows go into does not exist.');
    const claim = deps.claimRetry
        || ((a: string, c: string, e: string) => (nodeRequire('../stores/studioAppData/mailFileImports.mts') as { mailFileImportStore: () => { claimRetry: NonNullable<AgainDeps['claimRetry']> } }).mailFileImportStore().claimRetry(a, c, e));
    const claimed = await claim(app.id, String(connector.id), entryId);
    if (!claimed) throw refusal(409, 'not_retryable', 'This file cannot be imported again: it was tried again already, or where it came from is not known.');
    const candidate = candidateOf(claimed.file, claimed.ref);
    const ctx = { app, model, connector, deps };
    let result: FileResult;
    try {
        result = await importOne(ctx, candidate, table, await resolveIdentity(connector, app, deps), true);
    } catch (e) {
        // The claim is spent: a new entry says it failed (importOne wrote it for a file that was
        // already logged as importing), and that entry can itself be imported again.
        if (!(e as { entryId?: string | null })?.entryId) {
            const message = 'The import stopped before it was done; nothing of the file was added. Try again later.';
            await recordLog(ctx, [entryOf(candidate, { file: candidate.name, code: 'import_failed', message, ref: claimed.ref })]);
        }
        throw e;
    }
    await recordLog(ctx, [entryOf(candidate, result)]);
    return result;
}
