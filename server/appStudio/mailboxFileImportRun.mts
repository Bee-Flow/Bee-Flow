/**
 * A mailbox connector's FILE IMPORT, the parts that touch the mailbox and the table:
 * fetch an attached spreadsheet, check it like any upload, read its rows and write them
 * into the app table the setting names (mailboxFileImport.mts holds the rules).
 *
 * WHEN. connectorSync runs `runFileImport` inside a claimed sync, after the mail was
 * listed and BEFORE the messages are written. A file is imported once: when its message
 * is not in the messages table yet. Running first is what makes a failure safe:
 *   - a passing provider failure (busy, network) ends the sync before anything is
 *     written, so the next sync lists the same mail again and tries once more; after
 *     GIVE_UP_AFTER failed syncs in a row the file is reported and the mail goes on;
 *   - a file that will never import (wrong type, too large, not what it claims to be,
 *     a malware hit, no header row, nothing matching the table, too many rows) is
 *     reported in the sync summary and skipped; the other files of the run still go in.
 * One file is all or nothing: its rows are written in one batch.
 * Every file of a run, imported or skipped, is also written to the connector's import log
 * (stores/studioAppData/mailFileImports.mts), best effort: a log that cannot be written never
 * fails the sync. The log holds the file name and the reason; a server log line never does.
 *
 * GUARDS. The same ladder as every upload, before anything is parsed: the format by
 * name (or content type), the size before the download and after it, the bytes must
 * sniff as that format, and the malware scan. The spreadsheet reader adds its own
 * package checks and ceilings (20 MB, 10,000 rows). Nothing of a file reaches a log:
 * the log line carries counts and problem codes only.
 *
 * WHO. The mailbox is read with the identity the sync uses (the app owner), resolved
 * again here, so an owner who lost access to a shared mailbox gets the provider's
 * refusal at the moment of use, not a copy of an old answer.
 */

import { createRequire } from 'node:module';
import { envCap } from '../utils/envNumber.mts';
import type { FileImportEntry } from '../stores/studioAppData/mailFileImports.mts';
import {
    attachmentGrainOf, importCandidates, mapRows, planColumns,
    type Candidate, type FileImportConfig, type ImportFormat, type ImportTable,
} from './mailboxFileImport.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log') as { info: (m: string) => void; warn: (m: string) => void };

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: ImportTable[]; connectors?: Obj[] };
type Identity = { provider: string; tokens: unknown; onRefresh: unknown; mailbox: { address?: string } };
type Sheet = { header: unknown[]; rows: unknown[][]; sheet: string | null; truncated: boolean };
type ImportError = Error & { status?: number; code?: string };

export type ImportDeps = {
    resolveMailboxIdentity?: (connector: Obj, opts: { app: App; viewerId: string }) => Promise<Identity>;
    getAttachmentBytes?: (args: Obj) => Promise<{ buffer: Buffer }>;
    scanBuffer?: (buffer: Buffer) => Promise<{ clean?: boolean } | null>;
    writeRecordBatch: (app: App, model: Model, table: ImportTable, rows: Obj[], opts: { viewer: { id: string; role: string } }) => Promise<unknown[]>;
    compileKeyIndex: (table: ImportTable, column: string, keys: string[], filter: unknown) => { sql: string; params: unknown[] };
    query: (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<unknown>;
    runConnector?: (connector: Obj, ctx: Obj) => Promise<{ grains?: Array<{ rows?: unknown[] }>; meta?: Obj }>;
    env?: Record<string, string | undefined>;
    /** Appends the files of one run to the connector's import log (stores/studioAppData/mailFileImports.mts). */
    recordFileImports?: (app: App, connectorId: string, entries: FileImportEntry[]) => Promise<void>;
};

export type FileProblem = { file: string; code: string; message: string };
export type ImportSummary = { files: number; imported: number; rows: number; problems: FileProblem[] };

/** Failed syncs in a row after which a passing provider failure no longer holds the mail back. */
export const GIVE_UP_AFTER = 3;
/** Files the preview reads, so a dry run stays a quick look. */
export const PREVIEW_FILES = 3;
/** Rows of each file the preview shows. */
export const PREVIEW_ROWS = 10;

// The reader's own ceilings (core/dataEngine/sources/spreadsheetFile/formats): a cap of 0 means "no cap of our own".
const READER_MAX_BYTES = 20 * 1024 * 1024;
const READER_MAX_ROWS = 10_000;
const MAILBOX_KEY_FIELD = 'provider_message_id';

/**
 * The caps, read fresh on every run. Each is a whole number where 0 means no cap of its
 * own; the reader's ceilings still hold.
 *   STUDIO_MAIL_IMPORT_MAX_FILES       files one sync imports (default 25)
 *   STUDIO_MAIL_IMPORT_MAX_FILE_BYTES  bytes of one file (default 20 MB)
 *   STUDIO_MAIL_IMPORT_MAX_ROWS        rows of one file (default 10,000)
 */
export function importCaps(env: Record<string, string | undefined> = process.env): { maxFiles: number; maxBytes: number; maxRows: number } {
    const within = (n: number, ceiling: number) => (n > 0 ? Math.min(n, ceiling) : ceiling);
    return {
        maxFiles: envCap('STUDIO_MAIL_IMPORT_MAX_FILES', 25, env),
        maxBytes: within(envCap('STUDIO_MAIL_IMPORT_MAX_FILE_BYTES', READER_MAX_BYTES, env), READER_MAX_BYTES),
        maxRows: within(envCap('STUDIO_MAIL_IMPORT_MAX_ROWS', READER_MAX_ROWS, env), READER_MAX_ROWS),
    };
}

function problemError(code: string, message: string): ImportError {
    const e: ImportError = new Error(message);
    e.code = code;
    e.status = 422;
    return e;
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

// ── Fetch and check one file ────────────────────────────────────────────────

/** What a provider failure means for the import: a problem with this file, or a reason to try the whole sync again. */
function providerProblem(err: ImportError): ImportError | null {
    if (err.status === 413) return problemError('too_large', 'The file is larger than the import allows.');
    if (err.status === 415) return problemError('not_a_file', 'The attachment is a link or an embedded item, not a file.');
    if (err.status === 404) return problemError('attachment_gone', 'The attachment is no longer in the mailbox.');
    return null;
}

const EXPECTED_FAMILY: Readonly<Record<ImportFormat, readonly string[]>> = Object.freeze({
    xlsx: ['zip'], xls: ['ole'], csv: ['text'], tsv: ['text'], json: ['text'],
});

/** The bytes of one attachment, after every check an upload gets. Throws a problem, or a provider error to retry. */
export async function fetchChecked(candidate: Candidate, identity: Identity, maxBytes: number, deps: ImportDeps): Promise<Buffer> {
    if (candidate.size > maxBytes) throw problemError('too_large', 'The file is larger than the import allows.');
    const fetchBytes = deps.getAttachmentBytes || nodeRequire('./mailboxConnector').getAttachmentBytes;
    let buffer: Buffer;
    try {
        ({ buffer } = await fetchBytes({
            provider: identity.provider, tokens: identity.tokens, onRefresh: identity.onRefresh, mailbox: identity.mailbox,
            messageId: candidate.messageId, attachmentId: candidate.attachmentId, maxBytes,
            relocate: { threadKey: candidate.threadKey, name: candidate.name, size: candidate.size, inline: false },
        }));
    } catch (e) {
        throw providerProblem(e as ImportError) || e;
    }
    if (!buffer || !buffer.length) throw problemError('empty', 'The file is empty.');
    if (buffer.length > maxBytes) throw problemError('too_large', 'The file is larger than the import allows.');
    const { sniffFamily, scanBuffer } = nodeRequire('../middleware/uploadGuard');
    if (!EXPECTED_FAMILY[candidate.format].includes(sniffFamily(buffer))) {
        throw problemError('not_what_it_claims', 'The file is not what its name says it is.');
    }
    const verdict = await (deps.scanBuffer || scanBuffer)(buffer);
    if (verdict && verdict.clean === false) throw problemError('malware', 'The file did not pass the malware scan.');
    return buffer;
}

// ── Read one file ───────────────────────────────────────────────────────────

/** A JSON file as header + rows: a list of objects, or the first list of objects inside one. */
export function readJson(buffer: Buffer, maxRows: number): Sheet {
    let data: unknown;
    const text = buffer.toString('utf8');
    try {
        data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    } catch {
        throw problemError('unreadable', 'The file is not valid JSON.');
    }
    const list = Array.isArray(data) ? data : (isObject(data) ? Object.values(data).find(Array.isArray) : null);
    const objects = Array.isArray(list) ? list.filter(isObject) : [];
    if (!objects.length) throw problemError('header_missing', 'The file holds no list of records.');
    const header: string[] = [];
    for (const o of objects.slice(0, 100)) for (const k of Object.keys(o)) if (!header.includes(k)) header.push(k);
    const cell = (v: unknown) => (v === null || v === undefined ? null : (typeof v === 'object' ? JSON.stringify(v) : v));
    const rows = objects.slice(0, maxRows).map((o) => header.map((k) => cell(o[k])));
    return { header, rows, sheet: null, truncated: objects.length > maxRows };
}

/** The rows of a spreadsheet or CSV file through the shared reader; its refusals become problems. */
async function readSpreadsheet(buffer: Buffer, format: ImportFormat, fi: FileImportConfig, maxRows: number): Promise<Sheet> {
    const formats = nodeRequire('../core/dataEngine/sources/spreadsheetFile/formats');
    const sheet = typeof fi.sheet === 'number' ? fi.sheet - 1 : (fi.sheet ?? null);
    try {
        const read = await formats.readSheet(buffer, {
            format: format === 'tsv' ? 'csv' : format, sheet, headerRow: fi.headerRow || 1, maxRows,
        });
        return { header: read.header, rows: read.rows, sheet: read.sheet ?? null, truncated: !!read.truncated };
    } catch (e) {
        const err = e as ImportError;
        const code = err.code === 'header_missing' || err.code === 'sheet_missing' || err.code === 'spreadsheet_too_large' ? err.code : 'unreadable';
        throw problemError(code, code === 'unreadable' ? 'The file could not be read as a spreadsheet.' : String(err.message).slice(0, 200));
    }
}

/** One file's rows as field values, or a problem. */
async function readFile(buffer: Buffer, candidate: Candidate, fi: FileImportConfig, table: ImportTable, maxRows: number) {
    const sheet = candidate.format === 'json'
        ? readJson(buffer, maxRows)
        : await readSpreadsheet(buffer, candidate.format, fi, maxRows);
    if (sheet.truncated) throw problemError('too_many_rows', `The file has more than ${maxRows} rows; nothing of it was imported.`);
    const plan = planColumns(sheet.header, table, fi.columns);
    if (!plan.byField.size) throw problemError('no_matching_columns', 'None of the columns in the file match a field of the table.');
    const extra = fi.fileNameField ? { [fi.fileNameField]: candidate.name } : {};
    const { values, unreadableCells } = mapRows(sheet.rows, table, plan, extra);
    return { sheet: sheet.sheet, plan, values, unreadableCells };
}

// ── The sync ────────────────────────────────────────────────────────────────

/** The table the connector writes its messages into: its own table, or the messages level under the conversations. */
export function messageTableOf(model: Model, connector: Obj): ImportTable | null {
    const sync = isObject(connector.sync) ? connector.sync : {};
    const children = Array.isArray(sync.children) ? sync.children.filter(isObject) : [];
    const tableId = connector.groupIntoThreads
        ? (children.find((c) => c.level === 1) || children[0])?.tableId
        : sync.tableId;
    return (model.tables || []).find((t) => t && t.id === tableId) || null;
}

/** The candidates whose message is not stored yet: the files that have never been imported. */
async function unseen(app: App, model: Model, connector: Obj, candidates: Candidate[], deps: ImportDeps): Promise<{ fresh: Candidate[]; stored: number }> {
    const table = messageTableOf(model, connector);
    if (!table || !candidates.length) return { fresh: candidates, stored: 0 };
    const { existingKeyMap } = nodeRequire('./connectorSyncKeys');
    const known: Map<string, unknown> = await existingKeyMap(app, table, MAILBOX_KEY_FIELD, candidates.map((c) => c.messageId), deps);
    const fresh = candidates.filter((c) => !known.has(c.messageId));
    return { fresh, stored: candidates.length - fresh.length };
}

function resolveIdentity(connector: Obj, app: App, deps: ImportDeps): Promise<Identity> {
    const resolve = deps.resolveMailboxIdentity || nodeRequire('./mailboxIdentity').resolveMailboxIdentity;
    return resolve(connector, { app, viewerId: app.userId });
}

type RunCtx = { app: App; model: Model; connector: Obj; claim?: { consecutiveErrors?: number } | null; deps: ImportDeps };

/** Import one file; answers its row count, or a problem. Throws only a provider failure the sync should retry. */
async function importOne(ctx: RunCtx, candidate: Candidate, table: ImportTable, identity: Identity, giveUp: boolean): Promise<{ rows: number } | FileProblem> {
    const { app, model, connector, deps } = ctx;
    const fi = connector.fileImport as FileImportConfig;
    const caps = importCaps(deps.env);
    let values: Obj[];
    try {
        const buffer = await fetchChecked(candidate, identity, caps.maxBytes, deps);
        ({ values } = await readFile(buffer, candidate, fi, table, caps.maxRows));
    } catch (e) {
        const err = e as ImportError;
        const known = err.status === 422 && typeof err.code === 'string';
        if (!known && !giveUp) throw err;
        return { file: candidate.name, code: known ? String(err.code) : 'provider_failed', message: String(err.message || err).slice(0, 200) };
    }
    try {
        await deps.writeRecordBatch(app, model, table, values, { viewer: { id: app.userId, role: 'owner' } });
    } catch (e) {
        // The table refused the rows (a required field left empty, a quota): the file's
        // problem. Anything else (the database away) ends the sync, to be tried again.
        const err = e as ImportError;
        if (!(Number.isInteger(err.status) && Number(err.status) >= 400 && Number(err.status) < 500)) throw err;
        return { file: candidate.name, code: 'write_refused', message: String(err.message || err).slice(0, 200) };
    }
    return { rows: values.length };
}

/** Write the run's files to the import log. Best effort: a failure here never fails the sync, and the log line has counts only. */
async function recordLog(ctx: RunCtx, entries: FileImportEntry[]): Promise<void> {
    const { app, connector, deps } = ctx;
    if (!entries.length) return;
    try {
        if (deps.recordFileImports) await deps.recordFileImports(app, String(connector.id), entries);
        else await nodeRequire('../stores/studioAppData/mailFileImports.mts').mailFileImportStore().record(app.id, String(connector.id), app.userId, entries);
    } catch {
        log.warn(`[MailFileImport] ${app.id}/${String(connector.id)}: the import log could not be written for ${entries.length} files`);
    }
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
    for (const c of fresh.slice(now.length)) summary.problems.push({ file: c.name, code: 'over_file_cap', message: `One sync imports at most ${maxFiles} files.` });
    const identity = await resolveIdentity(connector, app, ctx.deps);
    const giveUp = (ctx.claim?.consecutiveErrors ?? 0) >= GIVE_UP_AFTER - 1;
    const imported: FileImportEntry[] = [];
    for (const candidate of now) {
        const res = await importOne(ctx, candidate, table, identity, giveUp);
        if ('rows' in res) {
            summary.imported += 1;
            summary.rows += res.rows;
            imported.push({ file: candidate.name, outcome: 'imported', rows: res.rows });
        } else summary.problems.push(res);
    }
    await recordLog(ctx, [
        ...imported,
        ...summary.problems.map((p): FileImportEntry => ({ file: p.file, outcome: 'skipped', rows: 0, code: p.code, message: p.message })),
    ]);
    const codes = summary.problems.map((p) => p.code).join(',');
    log.info(`[MailFileImport] ${app.id}/${String(connector.id)}: files=${summary.files} imported=${summary.imported} rows=${summary.rows}${codes ? ` problems=${codes}` : ''}`);
    return summary;
}

// ── The dry run ─────────────────────────────────────────────────────────────

export type PreviewFile = {
    file: string;
    sheet?: string | null;
    totalRows?: number;
    rows?: Obj[];
    mapping?: Array<{ field: string; column: string }>;
    ignoredColumns?: string[];
    missingColumns?: string[];
    unreadableCells?: number;
    problem?: { code: string; message: string };
};

/** Read one file for the preview: nothing is written, and every failure is just shown. */
async function previewOne(candidate: Candidate, fi: FileImportConfig, table: ImportTable, identity: Identity, deps: ImportDeps): Promise<PreviewFile> {
    const caps = importCaps(deps.env);
    try {
        const buffer = await fetchChecked(candidate, identity, caps.maxBytes, deps);
        const { sheet, plan, values, unreadableCells } = await readFile(buffer, candidate, fi, table, caps.maxRows);
        return {
            file: candidate.name, sheet, totalRows: values.length, rows: values.slice(0, PREVIEW_ROWS),
            mapping: plan.mapping, ignoredColumns: plan.ignoredColumns, missingColumns: plan.missingColumns, unreadableCells,
        };
    } catch (e) {
        const err = e as ImportError;
        const known = err.status === 422 && typeof err.code === 'string';
        return { file: candidate.name, problem: { code: known ? String(err.code) : 'provider_failed', message: String(err.message || err).slice(0, 200) } };
    }
}

/**
 * What the next sync would import, without writing anything: the mail in the connector's
 * look-back window, the files that match, and the first rows of the first files as they
 * would land in the table. The connector may be one that is not saved yet.
 */
export async function previewFileImport(app: App, model: Model, connector: Obj, deps: ImportDeps) {
    const fi = connector.fileImport;
    if (!isObject(fi)) throw problemError('no_file_import', 'This connector does not import files.');
    const table = (model.tables || []).find((t) => t && t.id === fi.tableId) || null;
    if (!table) throw problemError('table_missing', 'The table the rows go into does not exist.');
    const run = deps.runConnector || nodeRequire('./connectors').runConnector;
    const result = await run(connector, { app, viewerId: app.userId, params: {}, systemArgs: {}, trace: true });
    const candidates = importCandidates(attachmentGrainOf(result?.grains, connector), fi as FileImportConfig);
    const { fresh, stored } = await unseen(app, model, connector, candidates, deps);
    const identity = fresh.length ? await resolveIdentity(connector, app, deps) : null;
    const files: PreviewFile[] = [];
    for (const c of fresh.slice(0, PREVIEW_FILES)) files.push(await previewOne(c, fi as FileImportConfig, table, identity as Identity, deps));
    return {
        mailbox: typeof result?.meta?.mailbox === 'string' ? result.meta.mailbox : null,
        table: table.id,
        filesFound: candidates.length,
        alreadyImported: stored,
        wouldImport: fresh.length,
        files,
        notShown: Math.max(0, fresh.length - files.length),
    };
}
