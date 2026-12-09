/**
 * A mailbox connector's FILE IMPORT, the parts that touch the mailbox: fetch an attached
 * spreadsheet, check it like any upload, and hand it to the writer (mailboxFileImportRead.mts
 * reads it, mailboxFileImportWrite.mts writes the rows in batches; mailboxFileImport.mts holds
 * the rules).
 *
 * WHEN. connectorSync runs `runFileImport` inside a claimed sync, after the mail was
 * listed and BEFORE the messages are written. A file is imported once: when its message
 * is not in the messages table yet and the import log has no imported entry for it (a sync
 * that fails after some of its files went in lists the same mail again; those files stay
 * out). Running first is what makes a failure safe:
 *   - a passing provider failure (busy, network) ends the sync before anything is
 *     written, so the next sync lists the same mail again and tries once more; after
 *     GIVE_UP_AFTER failed syncs in a row the file is reported and the mail goes on;
 *   - a file that will never import (wrong type, too large, not what it claims to be,
 *     a malware hit, no header row, nothing matching the table, more rows than allowed) is
 *     reported in the sync summary and skipped; the other files of the run still go in.
 * A skipped file can be imported again from its log entry (mailboxFileImportAgain.mts).
 * Every file of a run, imported or skipped, is also written to the connector's import log
 * (stores/studioAppData/mailFileImports.mts), best effort: a log that cannot be written never
 * fails the sync. The log holds the file name, where its attachment was, the counts and the
 * reason; a server log line never does.
 *
 * GUARDS. The same ladder as every upload, before anything is parsed: the format by
 * name (or content type), the size before the download and after it, the bytes must
 * sniff as that format, and the malware scan. The reader adds its own package checks.
 * Nothing of a file reaches a log: the log line carries counts and problem codes only.
 *
 * WHO. The mailbox is read with the identity the sync uses (the app owner), resolved
 * again here, so an owner who lost access to a shared mailbox gets the provider's
 * refusal at the moment of use, not a copy of an old answer.
 */

import { createRequire } from 'node:module';
import { envCap } from '../utils/envNumber.mts';
import { fileImportKey, type FileImportEntry } from '../stores/studioAppData/mailFileImports.mts';
import {
    attachmentGrainOf, importCandidates,
    type Candidate, type FileImportConfig, type ImportFormat, type ImportTable,
} from './mailboxFileImport.mts';
import { importFile, type WriteDeps, type FileTarget } from './mailboxFileImportWrite.mts';
import { problemError, readerFor } from './mailboxFileImportRead.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log') as { info: (m: string) => void; warn: (m: string) => void };

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: ImportTable[]; connectors?: Obj[] };
type Identity = { provider: string; tokens: unknown; onRefresh: unknown; mailbox: { address?: string } };
type ImportError = Error & { status?: number; code?: string; limit?: unknown; used?: unknown; total?: unknown; entryId?: string | null };

export type ImportDeps = WriteDeps & {
    resolveMailboxIdentity?: (connector: Obj, opts: { app: App; viewerId: string }) => Promise<Identity>;
    getAttachmentBytes?: (args: Obj) => Promise<{ buffer: Buffer }>;
    scanBuffer?: (buffer: Buffer) => Promise<{ clean?: boolean } | null>;
    compileKeyIndex: (table: ImportTable, column: string, keys: string[], filter: unknown) => { sql: string; params: unknown[] };
    query: (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<unknown>;
    runConnector?: (connector: Obj, ctx: Obj) => Promise<{ grains?: Array<{ rows?: unknown[] }>; meta?: Obj }>;
    env?: Record<string, string | undefined>;
    /** Appends the files of one run to the connector's import log (stores/studioAppData/mailFileImports.mts). */
    recordFileImports?: (app: App, connectorId: string, entries: FileImportEntry[]) => Promise<void>;
    /** Sets the outcome of a file that was logged as importing. */
    finishFileImport?: (entryId: string, entry: FileImportEntry) => Promise<void>;
    /** The files of these messages the import log has as imported (fileImportKey keys). */
    importedKeys?: (app: App, connectorId: string, messageIds: string[]) => Promise<Set<string>>;
    /** Refreshes the claim on the connector's sync, for its holder only (stores/studioAppData/connectorSync.js). */
    touchSync?: (appId: string, connectorId: string, claimToken: string) => Promise<boolean>;
};

/** `limit` and `total`: the numbers a limit's sentence names (a cap and the file's rows), for the log to show. */
export type FileProblem = { file: string; code: string; message: string; entryId?: string | null; ref?: FileImportEntry['ref']; limit?: number; total?: number; done?: number };
export type ImportSummary = { files: number; imported: number; rows: number; problems: FileProblem[] };

/** Failed syncs in a row after which a passing provider failure no longer holds the mail back. */
export const GIVE_UP_AFTER = 3;

const MB = 1024 * 1024;
/**
 * Bytes of one file, by default. Derived from what was measured reading generated price lists
 * (7 and 30 columns, 100,000 to 1,000,000 rows) through formats/bulkRead.mts:
 *   csv   peak memory about 3 × the file (the bytes plus the decoded text), whatever the rows;
 *   xlsx  peak memory about 11 × the file when most cells are distinct text (the shared-string
 *         table is the one part of a workbook the streaming reader has to hold): a 54 MB
 *         workbook of 1,000,000 × 7 rows read in 18 s within a 600 MB heap.
 * Imports run one at a time per server (SPREADSHEET_BULK_READ_CONCURRENCY). The smallest
 * server the self-hosting guide sizes runs Node with a 2,560 MB heap; a 100 MB workbook needs
 * about 1.1 GB of it, which leaves more than half for everything else. A mail provider rarely
 * delivers more than that anyway (the usual mail limits lie between 25 and 150 MB).
 */
export const DEFAULT_MAX_FILE_BYTES = 100 * MB;
/** The inflated size an .xlsx may reach, per byte of the file (the zip guard's ratio check stays). */
const INFLATE_PER_BYTE = 20;

/**
 * The caps, read fresh on every run. Each is a whole number where 0 means no cap of its own.
 *   STUDIO_MAIL_IMPORT_MAX_FILES       files one sync imports (default 25)
 *   STUDIO_MAIL_IMPORT_MAX_FILE_BYTES  bytes of one file (default 100 MB, see above)
 *   STUDIO_MAIL_IMPORT_MAX_ROWS        rows of one file (default 0: the table's own limits apply,
 *                                      STUDIO_APP_MAX_ROWS_PER_TABLE and the app's storage size)
 */
export function importCaps(env: Record<string, string | undefined> = process.env): { maxFiles: number; maxBytes: number; maxRows: number; maxInflated: number } {
    const maxBytes = envCap('STUDIO_MAIL_IMPORT_MAX_FILE_BYTES', DEFAULT_MAX_FILE_BYTES, env);
    return {
        maxFiles: envCap('STUDIO_MAIL_IMPORT_MAX_FILES', 25, env),
        maxBytes,
        maxRows: envCap('STUDIO_MAIL_IMPORT_MAX_ROWS', 0, env),
        maxInflated: (maxBytes > 0 ? maxBytes : 1024 * MB) * INFLATE_PER_BYTE,
    };
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const fmt = (n: number): string => n.toLocaleString('en-US');

// ── Fetch and check one file ────────────────────────────────────────────────

function tooLarge(maxBytes: number): ImportError {
    return problemError('too_large', maxBytes > 0
        ? `The file is larger than the ${fmt(Math.round(maxBytes / MB))} MB the import takes. Your administrator can raise the limit (STUDIO_MAIL_IMPORT_MAX_FILE_BYTES).`
        : 'The file is larger than the mailbox delivers.', maxBytes > 0 ? { limit: maxBytes } : {});
}

/** What a provider failure means for the import: a problem with this file, or a reason to try the whole sync again. */
function providerProblem(err: ImportError, maxBytes: number): ImportError | null {
    if (err.status === 413) return tooLarge(maxBytes);
    if (err.status === 415) return problemError('not_a_file', 'The attachment is a link or an embedded item, not a file.');
    if (err.status === 404) return problemError('attachment_gone', 'The attachment is no longer in the mailbox.');
    return null;
}

const EXPECTED_FAMILY: Readonly<Record<ImportFormat, readonly string[]>> = Object.freeze({
    xlsx: ['zip'], xls: ['ole'], csv: ['text'], tsv: ['text'], json: ['text'],
});

/** The bytes of one attachment, after every check an upload gets. Throws a problem, or a provider error to retry. */
export async function fetchChecked(candidate: Candidate, identity: Identity, maxBytes: number, deps: ImportDeps): Promise<Buffer> {
    if (maxBytes > 0 && candidate.size > maxBytes) throw tooLarge(maxBytes);
    const fetchBytes = deps.getAttachmentBytes || nodeRequire('./mailboxConnector').getAttachmentBytes;
    let buffer: Buffer;
    try {
        ({ buffer } = await fetchBytes({
            provider: identity.provider, tokens: identity.tokens, onRefresh: identity.onRefresh, mailbox: identity.mailbox,
            messageId: candidate.messageId, attachmentId: candidate.attachmentId, maxBytes: maxBytes > 0 ? maxBytes : Number.MAX_SAFE_INTEGER,
            relocate: { threadKey: candidate.threadKey, name: candidate.name, size: candidate.size, inline: false },
        }));
    } catch (e) {
        throw providerProblem(e as ImportError, maxBytes) || e;
    }
    if (!buffer || !buffer.length) throw problemError('empty', 'The file is empty.');
    if (maxBytes > 0 && buffer.length > maxBytes) throw tooLarge(maxBytes);
    const { sniffFamily, scanBuffer } = nodeRequire('../middleware/uploadGuard');
    if (!EXPECTED_FAMILY[candidate.format].includes(sniffFamily(buffer))) {
        throw problemError('not_what_it_claims', 'The file is not what its name says it is.');
    }
    const verdict = await (deps.scanBuffer || scanBuffer)(buffer);
    if (verdict && verdict.clean === false) throw problemError('malware', 'The file did not pass the malware scan.');
    return buffer;
}

// ── The sync ────────────────────────────────────────────────────────────────

const MAILBOX_KEY_FIELD = 'provider_message_id';

/** The table the connector writes its messages into: its own table, or the messages level under the conversations. */
export function messageTableOf(model: Model, connector: Obj): ImportTable | null {
    const sync = isObject(connector.sync) ? connector.sync : {};
    const children = Array.isArray(sync.children) ? sync.children.filter(isObject) : [];
    const tableId = connector.groupIntoThreads
        ? (children.find((c) => c.level === 1) || children[0])?.tableId
        : sync.tableId;
    return (model.tables || []).find((t) => t && t.id === tableId) || null;
}

/**
 * Whether the table the connector's files go into holds any row: false when it is empty (a file
 * the log has as imported is then not in it, whatever the log says), null when it cannot be told.
 */
export async function importTableHoldsRows(app: App, model: Model, connector: Obj, deps: Partial<Pick<ImportDeps, 'query'>>): Promise<boolean | null> {
    const fi = isObject(connector.fileImport) ? connector.fileImport : null;
    const table = fi ? (model.tables || []).find((t) => t && t.id === fi.tableId) : null;
    if (!table || typeof deps.query !== 'function') return null;
    const { qi } = nodeRequire('../core/dataEngine/queryCompilerBase') as { qi: (n: string) => string };
    try {
        const res = await deps.query(app.userId, app.id, `SELECT 1 AS one FROM ${qi(table.key)} LIMIT 1`, []) as { rows?: unknown[] } | null;
        return Array.isArray(res?.rows) ? res.rows.length > 0 : null;
    } catch {
        return null;
    }
}

/**
 * The files of these candidates the import log has as imported, and still in the table: a table
 * with no row at all holds none of them. A log that cannot be read leaves the stored messages to
 * decide.
 */
async function loggedImported(app: App, model: Model, connector: Obj, candidates: Candidate[], deps: ImportDeps): Promise<Set<string>> {
    if (!candidates.length) return new Set();
    const lookup = deps.importedKeys || ((a: App, c: string, ids: string[]) => nodeRequire('../stores/studioAppData/mailFileImports.mts').mailFileImportStore().importedKeys(a.id, c, ids));
    let logged: Set<string>;
    try {
        logged = await lookup(app, String(connector.id), [...new Set(candidates.map((c) => c.messageId))]);
    } catch {
        return new Set();
    }
    if (logged.size && (await importTableHoldsRows(app, model, connector, deps)) === false) return new Set();
    return logged;
}

/**
 * The candidates never imported (`fresh`: their message is not stored yet and the log has no
 * imported entry for the file), and the others (`known`).
 */
export async function unseen(app: App, model: Model, connector: Obj, candidates: Candidate[], deps: ImportDeps): Promise<{ fresh: Candidate[]; known: Candidate[] }> {
    if (!candidates.length) return { fresh: [], known: [] };
    const table = messageTableOf(model, connector);
    const { existingKeyMap } = nodeRequire('./connectorSyncKeys');
    const stored: Map<string, unknown> = table ? await existingKeyMap(app, table, MAILBOX_KEY_FIELD, candidates.map((c) => c.messageId), deps) : new Map();
    const logged = await loggedImported(app, model, connector, candidates.filter((c) => !stored.has(c.messageId)), deps);
    const isKnown = (c: Candidate) => stored.has(c.messageId) || logged.has(fileImportKey(c.messageId, c.name, c.size));
    return { fresh: candidates.filter((c) => !isKnown(c)), known: candidates.filter(isKnown) };
}

export function resolveIdentity(connector: Obj, app: App, deps: ImportDeps): Promise<Identity> {
    const resolve = deps.resolveMailboxIdentity || nodeRequire('./mailboxIdentity').resolveMailboxIdentity;
    return resolve(connector, { app, viewerId: app.userId });
}

export const refOf = (c: Candidate) => ({ messageId: c.messageId, attachmentId: c.attachmentId, threadKey: c.threadKey, size: c.size, format: c.format });

type RunCtx = { app: App; model: Model; connector: Obj; claim?: { consecutiveErrors?: number; claimToken?: string | null } | null; deps: ImportDeps };
export type FileResult = { rows: number; counts: import('../stores/studioAppData/mailFileImports.mts').ImportCounts; entryId: string | null } | FileProblem;

/** A refused table write, worded with the limit it hit when there is one. */
function writeRefused(err: ImportError): string {
    if (err.code === 'quota_exceeded' && Number(err.limit) > 0) {
        return `The table is full: it may hold ${fmt(Number(err.limit))} rows. Nothing of the file was added. Your administrator can raise the limit.`;
    }
    return String(err.message || err).slice(0, 200);
}

/**
 * A failure as the file's problem, or (null) one that ends the sync to be tried again. `writing`:
 * the failure came from the table, where a 4xx (a required field left empty, a quota) is the
 * file's problem; from the mailbox only a known problem is, and a passing one gives up after
 * GIVE_UP_AFTER syncs.
 */
function asProblem(candidate: Candidate, err: ImportError, { giveUp, writing }: { giveUp: boolean; writing: boolean }): FileProblem | null {
    const numbers = {
        ...(Number(err.limit) > 0 ? { limit: Number(err.limit) } : {}),
        ...(Number(err.total) > 0 ? { total: Number(err.total) } : {}),
    };
    const base = { file: candidate.name, entryId: err.entryId ?? null, ref: refOf(candidate), ...numbers };
    if (err.status === 422 && typeof err.code === 'string') return { ...base, code: err.code, message: String(err.message).slice(0, 300) };
    if (writing && Number.isInteger(err.status) && Number(err.status) >= 400 && Number(err.status) < 500) return { ...base, code: 'write_refused', message: writeRefused(err) };
    if (writing || !giveUp) return null;
    return { ...base, code: 'provider_failed', message: String(err.message || err).slice(0, 200) };
}

const STOPPED = 'The import stopped before it was done; nothing of the file was added. Try again later.';

type Stopped = { done: number; total: number; rolledBack: boolean };

/**
 * A write that stopped and could not take its rows back: the entry says how far it got, so it
 * never looks complete, and that importing the file again finishes it (the next attempt removes
 * those rows first, or matches them by key).
 */
function stoppedPartWay(candidate: Candidate, err: ImportError): FileProblem | null {
    const p = (err as { partial?: Stopped }).partial;
    if (!p || p.rolledBack || !p.done) return null;
    return {
        file: candidate.name, code: 'import_partial', entryId: err.entryId ?? null, ref: refOf(candidate), total: p.total, done: p.done,
        message: `The import stopped after ${fmt(p.done)} of ${fmt(p.total)} rows; the rows it wrote stay in the table. Importing the file again finishes it without adding any row twice.`,
    };
}

/**
 * The seams of the write, with the claim on the sync the import runs in kept fresh by each file's
 * heartbeat (mailboxFileImportAttempt.mts). Only inside a claimed sync: "Import again" and a forced
 * run hold no claim. Best effort: a refresh that fails is tried again at the next beat, and never
 * fails the import.
 */
function withClaimKept(ctx: RunCtx): ImportDeps {
    const token = ctx.claim?.claimToken;
    const touch = ctx.deps.touchSync;
    if (!token || !touch) return ctx.deps;
    const appId = ctx.app.id;
    const connectorId = String(ctx.connector.id);
    return { ...ctx.deps, keepClaim: () => touch(appId, connectorId, token).catch(() => false) };
}

/** Import one file; answers its counts, or a problem. Throws only a failure the sync should retry. */
export async function importOne(ctx: RunCtx, candidate: Candidate, table: ImportTable, identity: Identity, giveUp: boolean): Promise<FileResult> {
    const { app, model, connector } = ctx;
    const deps = withClaimKept(ctx);
    const fi = connector.fileImport as FileImportConfig;
    const caps = importCaps(deps.env);
    let writing = false;
    try {
        const buffer = await fetchChecked(candidate, identity, caps.maxBytes, deps);
        writing = true;
        const target: FileTarget = { app, model, connectorId: String(connector.id), table, fi, file: candidate.name, ref: refOf(candidate) };
        const done = await importFile(readerFor(buffer, candidate.format, fi, caps), target, { maxRows: caps.maxRows, deps });
        return { rows: done.rows, counts: done.counts, entryId: done.entryId };
    } catch (e) {
        const err = e as ImportError;
        const stopped = stoppedPartWay(candidate, err);
        const problem = asProblem(candidate, err, { giveUp, writing });
        if (problem) return stopped || problem;
        // The file's entry shows it as importing: it says it stopped, and how far, before the sync tries again.
        if (err.entryId) {
            const said = stopped || { file: candidate.name, code: 'import_failed', message: STOPPED, ref: refOf(candidate) };
            await recordLog(ctx, [{ ...entryOf(candidate, said), entryId: err.entryId }]);
        }
        throw e;
    }
}


/** Write the run's files to the import log. Best effort: a failure here never fails the sync, and the log line has counts only. */
export async function recordLog(ctx: { app: App; connector: Obj; deps: ImportDeps }, entries: Array<FileImportEntry & { entryId?: string | null }>): Promise<void> {
    const { app, connector, deps } = ctx;
    if (!entries.length) return;
    const store = () => nodeRequire('../stores/studioAppData/mailFileImports.mts').mailFileImportStore();
    try {
        for (const e of entries.filter((x) => x.entryId)) await (deps.finishFileImport || ((id, entry) => store().finish(id, entry)))(String(e.entryId), e);
        const fresh = entries.filter((x) => !x.entryId).map(({ entryId: _e, ...rest }) => rest);
        if (!fresh.length) return;
        if (deps.recordFileImports) await deps.recordFileImports(app, String(connector.id), fresh);
        else await store().record(app.id, String(connector.id), app.userId, fresh);
    } catch {
        log.warn(`[MailFileImport] ${app.id}/${String(connector.id)}: the import log could not be written for ${entries.length} files`);
    }
}

/** The log entry of one file's result. */
export function entryOf(candidate: Candidate, res: FileResult): FileImportEntry & { entryId?: string | null } {
    if ('rows' in res) return { file: candidate.name, outcome: 'imported', rows: res.rows, counts: res.counts, ref: refOf(candidate), entryId: res.entryId };
    return {
        file: res.file, outcome: 'skipped', rows: res.done ?? 0, code: res.code, message: res.message, ref: res.ref ?? null, entryId: res.entryId ?? null,
        limit: res.limit ?? null, ...(res.total ? { counts: { total: res.total } } : {}),
    };
}

/**
 * Import the attached files of the mail this sync found for the first time.
 * Answers null when the connector has no file import, else what happened.
 */
export async function runFileImport(ctx: RunCtx, grains: Array<{ rows?: unknown[] }> | null): Promise<ImportSummary | null> {
    const { app, model, connector } = ctx;
    const fi = connector.fileImport;
    if (!isObject(fi)) return null;
    const table = (model.tables || []).find((t) => t && t.id === fi.tableId) || null;
    if (!table) return null;
    const candidates = importCandidates(attachmentGrainOf(grains, connector), fi as FileImportConfig);
    const { fresh } = await unseen(app, model, connector, candidates, ctx.deps);
    const summary: ImportSummary = { files: fresh.length, imported: 0, rows: 0, problems: [] };
    if (!fresh.length) return summary;

    const { maxFiles } = importCaps(ctx.deps.env);
    const now = maxFiles > 0 ? fresh.slice(0, maxFiles) : fresh;
    const entries: Array<FileImportEntry & { entryId?: string | null }> = [];
    for (const c of fresh.slice(now.length)) {
        const p: FileProblem = { file: c.name, code: 'over_file_cap', message: `One sync imports at most ${maxFiles} files.`, ref: refOf(c) };
        summary.problems.push(p);
        entries.push(entryOf(c, p));
    }
    const identity = await resolveIdentity(connector, app, ctx.deps);
    const giveUp = (ctx.claim?.consecutiveErrors ?? 0) >= GIVE_UP_AFTER - 1;
    try {
        for (const candidate of now) {
            const res = await importOne(ctx, candidate, table, identity, giveUp);
            entries.push(entryOf(candidate, res));
            if ('rows' in res) {
                summary.imported += 1;
                summary.rows += res.rows;
            } else summary.problems.push({ file: res.file, code: res.code, message: res.message });
        }
    } catch (e) {
        // A later file ends the sync. The files already written still get their outcome (so the next
        // sync, which lists the same mail, leaves them out), and so does every entry shown as importing;
        // a file only skipped is logged by the sync that gets through, once.
        await recordLog(ctx, entries.filter((x) => x.entryId || x.outcome === 'imported'));
        throw e;
    }
    await recordLog(ctx, [...entries.filter((e) => e.outcome === 'imported'), ...entries.filter((e) => e.outcome !== 'imported')]);
    const codes = summary.problems.map((p) => p.code).join(',');
    log.info(`[MailFileImport] ${app.id}/${String(connector.id)}: files=${summary.files} imported=${summary.imported} rows=${summary.rows}${codes ? ` problems=${codes}` : ''}`);
    return summary;
}
