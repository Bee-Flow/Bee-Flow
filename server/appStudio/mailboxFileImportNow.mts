/**
 * "Import now": the newest matching file in the mailbox is imported, whether or not a sync saw
 * its mail before. A sync imports a file only when it finds its mail for the first time
 * (mailboxFileImportRun.mts), so a file import switched on AFTER the mail was synced never brings
 * that file in; this is how a person gets it in anyway.
 *
 * The mailbox is read over the connector's look-back window, as the preview reads it
 * (mailboxFileImportPreview.mts: no watermark). The newest file is the one whose mail was
 * received last; the provider's listing order is not that order in every mode (a threaded
 * connector lists its messages per conversation), so the files are ranked by their message's
 * received time, as the file sample ranks them (mailboxSamples.mts).
 *
 * NOT TWICE. A keyless import adds every row of a file each time it runs, so the file is refused
 * when the import log has it as imported and the table holds rows (emptying the table clears the
 * log of the imports that write into it, emptyAppData.mts), and left alone while an attempt at it is importing (a
 * live `importing` entry, stores/studioAppData/mailFileImports.mts). A file whose mail is not stored
 * yet is the next sync's, which imports it by itself: importing it here as well would race that
 * sync (mailboxFileImportAgain.mts refuses the same case). Two clicks on the same server are kept
 * apart before the attempt has an entry (the download and the first read come before it).
 *
 * It runs exactly the import a sync runs for a new file (mailboxFileImportRun.mts importOne), as
 * the app owner, and writes the log entry the way "Import again" does. Nothing of a file reaches a
 * server log line.
 */

import { createRequire } from 'node:module';
import { attachmentGrainOf, importCandidates, type Candidate, type FileImportConfig, type ImportTable } from './mailboxFileImport.mts';
import { entryOf, importOne, importTableHoldsRows, recordLog, refOf, resolveIdentity, unseen, type FileResult, type ImportDeps } from './mailboxFileImportRun.mts';
import { fileImportKey } from '../stores/studioAppData/mailFileImports.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: ImportTable[]; connectors?: Obj[] };
type Grains = Array<{ rows?: unknown[] }> | null | undefined;

/** One attached file as the log keys it: its message, its name and its size. */
export type LoggedFile = { messageId: string; file: string; size: number };

export type NowDeps = ImportDeps & {
    /** Whether an attempt at this file is importing right now (a live `importing` entry). */
    importingNow?: (appId: string, connectorId: string, file: LoggedFile) => Promise<boolean>;
};

/** What "import now" found: nothing to do, an attempt already running, or the import it started. */
export type NowStart =
    | { outcome: 'none'; code: 'no_matching_file' | 'already_imported' | 'sync_imports'; file?: string }
    | { outcome: 'running'; file: string }
    | { outcome: 'started'; file: string; done: Promise<FileResult> };

type Store = {
    importedKeys: (appId: string, connectorId: string, messageIds: string[]) => Promise<Set<string>>;
    importingNow: (appId: string, connectorId: string, file: LoggedFile) => Promise<boolean>;
};
const store = (): Store => (nodeRequire('../stores/studioAppData/mailFileImports.mts') as { mailFileImportStore: () => Store }).mailFileImportStore();

const STOPPED = 'The import stopped before it was done; nothing of the file was added. Try again later.';

/** The files an "import now" of this server is working on, until their attempt has its own entry and after. */
const inFlight = new Set<string>();

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function refusal(status: number, code: string, message: string): Error {
    return Object.assign(new Error(message), { status, code });
}

/**
 * The newest of these candidates: the one whose message was received last. The messages are the
 * grain above the attachments (the flat messages, or the messages under the conversations). A
 * message without a received time ranks last; equal times keep the provider's order.
 */
export function newestCandidate(grains: Grains, connector: Obj, candidates: Candidate[]): Candidate | null {
    const grain = Array.isArray(grains) ? grains[connector.groupIntoThreads ? 1 : 0] : null;
    const messages = Array.isArray(grain?.rows) ? grain.rows.filter(isObject) : [];
    const receivedAt = new Map(messages.map((m) => [str(m.provider_message_id), str(m.received_at)]));
    const at = (c: Candidate) => receivedAt.get(c.messageId) || '';
    return [...candidates].sort((a, b) => at(b).localeCompare(at(a)))[0] ?? null;
}

const loggedFileOf = (c: Candidate): LoggedFile => ({ messageId: c.messageId, file: c.name, size: c.size });

/**
 * Whether the import log has this file as imported for the connector, and the table holds rows: an
 * empty table holds none of the file's rows, whatever the log says. A log that cannot be read
 * fails the request: nothing is imported blind.
 */
async function wasImported(ctx: { app: App; model: Model; connector: Obj }, pick: Candidate, deps: NowDeps): Promise<boolean> {
    const lookup = deps.importedKeys || ((a: App, c: string, ids: string[]) => store().importedKeys(a.id, c, ids));
    const keys = await lookup(ctx.app, String(ctx.connector.id), [pick.messageId]);
    if (!keys.has(fileImportKey(pick.messageId, pick.name, pick.size))) return false;
    return (await importTableHoldsRows(ctx.app, ctx.model, ctx.connector, deps)) !== false;
}

/** Import one file and log its outcome, the way "Import again" does; a failure that ends the import is logged too. */
async function runImport(ctx: { app: App; model: Model; connector: Obj; deps: NowDeps }, candidate: Candidate, table: ImportTable): Promise<FileResult> {
    let result: FileResult;
    try {
        result = await importOne(ctx, candidate, table, await resolveIdentity(ctx.connector, ctx.app, ctx.deps), true);
    } catch (e) {
        // importOne wrote the outcome itself for a file that was already logged as importing.
        if (!(e as { entryId?: string | null })?.entryId) {
            await recordLog(ctx, [entryOf(candidate, { file: candidate.name, code: 'import_failed', message: STOPPED, ref: refOf(candidate) })]);
        }
        throw e;
    }
    await recordLog(ctx, [entryOf(candidate, result)]);
    return result;
}

/** The newest matching file in the connector's look-back window, or null. */
async function newestFile(app: App, connector: Obj, deps: NowDeps): Promise<Candidate | null> {
    const run = deps.runConnector || nodeRequire('./connectors').runConnector;
    const result = await run(connector, { app, viewerId: app.userId, params: {}, systemArgs: {}, trace: true });
    const candidates = importCandidates(attachmentGrainOf(result?.grains, connector), connector.fileImport as FileImportConfig);
    return newestCandidate(result?.grains, connector, candidates);
}

/**
 * Import the newest matching file in the mailbox now. Answers what it found before the import
 * runs: no file, a file already imported, a file the next sync imports, an attempt at the file
 * already running, or the import it started (`done` settles with its outcome). Refuses a
 * connector without a file import (400) or without its table (409).
 */
export async function importNow(app: App, model: Model, connector: Obj, deps: NowDeps): Promise<NowStart> {
    const fi = connector.fileImport;
    if (!isObject(fi)) throw refusal(400, 'no_file_import', 'This connector does not import files.');
    const table = (model.tables || []).find((t) => t && t.id === (fi as FileImportConfig).tableId) || null;
    if (!table) throw refusal(409, 'table_missing', 'The table the rows go into does not exist.');
    const pick = await newestFile(app, connector, deps);
    if (!pick) return { outcome: 'none', code: 'no_matching_file' };
    const file = pick.name;
    if (await wasImported({ app, model, connector }, pick, deps)) return { outcome: 'none', code: 'already_imported', file };
    const connectorId = String(connector.id);
    const live = deps.importingNow || ((a: string, c: string, f: LoggedFile) => store().importingNow(a, c, f));
    if (await live(app.id, connectorId, loggedFileOf(pick))) return { outcome: 'running', file };
    const { fresh } = await unseen(app, model, connector, [pick], deps);
    if (fresh.length) return { outcome: 'none', code: 'sync_imports', file };
    const key = `${app.id}\u0000${connectorId}\u0000${fileImportKey(pick.messageId, pick.name, pick.size)}`;
    // Checked and taken in one turn of the event loop, after the last await.
    if (inFlight.has(key)) return { outcome: 'running', file };
    inFlight.add(key);
    const done = runImport({ app, model, connector, deps }, pick, table).finally(() => { inFlight.delete(key); });
    return { outcome: 'started', file, done };
}
