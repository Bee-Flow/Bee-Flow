/**
 * "Import again": a file the import skipped (too large then, a limit since raised, a read that
 * failed, an import that stopped part-way) is fetched from the mailbox once more and imported
 * with the connector's CURRENT settings and limits. The log entry says where the attachment was
 * (stores/studioAppData/mailFileImports.mts); the entry is claimed first, so two clicks import it
 * once, and an entry whose file was handled again since cannot be claimed. The result is a new log
 * entry; the old one keeps what happened then.
 *
 * A file whose mail is not stored yet is the next sync's: a sync that failed lists that mail again
 * and imports the file by itself (mailboxFileImportRun.mts). Importing it from here as well would
 * race that sync and add the rows twice, so it is refused and the entry stays as it is.
 *
 * It runs exactly the import a sync runs for a new file (mailboxFileImportRun.mts importOne):
 * the same guards, the same reader, the same writer, as the app owner. A passing mailbox failure
 * is reported on the new entry rather than retried: the person can press the button again.
 */

import { createRequire } from 'node:module';
import { IMPORT_FORMATS, type Candidate, type FileImportConfig, type ImportFormat, type ImportTable } from './mailboxFileImport.mts';
import { entryOf, importOne, recordLog, resolveIdentity, unseen, type FileResult, type ImportDeps } from './mailboxFileImportRun.mts';
import type { AttachmentRef } from '../stores/studioAppData/mailFileImports.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: ImportTable[]; connectors?: Obj[] };

type RetryTarget = { file: string; ref: AttachmentRef };

export type AgainDeps = ImportDeps & {
    /** Where the attachment of an entry that can be imported again was, without claiming it. */
    retryable?: (appId: string, connectorId: string, entryId: string) => Promise<RetryTarget | null>;
    claimRetry?: (appId: string, connectorId: string, entryId: string) => Promise<RetryTarget | null>;
};

type RetryStore = { retryable: NonNullable<AgainDeps['retryable']>; claimRetry: NonNullable<AgainDeps['claimRetry']> };
const retryStore = (): RetryStore => (nodeRequire('../stores/studioAppData/mailFileImports.mts') as { mailFileImportStore: () => RetryStore }).mailFileImportStore();

const NOT_RETRYABLE = 'This file cannot be imported again: it was tried again already, it was handled again since, or where it came from is not known.';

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
 * known attachment, that was already tried again or handled again since, or whose mail the next
 * sync still imports by itself.
 */
export async function importAgain(app: App, model: Model, connector: Obj, entryId: string, deps: AgainDeps): Promise<FileResult> {
    const fi = connector.fileImport;
    if (!isObject(fi)) throw refusal(400, 'no_file_import', 'This connector does not import files.');
    const table = (model.tables || []).find((t) => t && t.id === (fi as FileImportConfig).tableId) || null;
    if (!table) throw refusal(409, 'table_missing', 'The table the rows go into does not exist.');
    const peek = deps.retryable || ((a: string, c: string, e: string) => retryStore().retryable(a, c, e));
    const seen = await peek(app.id, String(connector.id), entryId);
    if (!seen) throw refusal(409, 'not_retryable', NOT_RETRYABLE);
    const { fresh } = await unseen(app, model, connector, [candidateOf(seen.file, seen.ref)], deps);
    if (fresh.length) throw refusal(409, 'sync_retries', 'The next sync imports this file by itself: its mail is not stored yet. The list then shows how it went.');
    const claim = deps.claimRetry || ((a: string, c: string, e: string) => retryStore().claimRetry(a, c, e));
    const claimed = await claim(app.id, String(connector.id), entryId);
    if (!claimed) throw refusal(409, 'not_retryable', NOT_RETRYABLE);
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
