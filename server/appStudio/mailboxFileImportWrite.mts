/**
 * A mailbox connector's file import, ONE FILE from its checked bytes to its rows in the table
 * (mailboxFileImportRun.mts fetches and checks the bytes and runs this per file).
 *
 * TWO PASSES. The file is read once to count its rows and check its header, then again to
 * write them, in batches of WRITE_BATCH rows (formats/bulkRead.mts keeps memory bounded by the
 * batch). The first pass is what lets a file that is too large, or that cannot be read to its
 * end, be refused before a single row is written, and what lets the log say "120,000 of
 * 310,000 rows" while it runs.
 *
 * WRITING. Without a key every row is added (writeRecordBatch, multi-row inserts). With a key
 * (`fileImport.matchOn`, one or more fields) every row goes through upsertByKey.mts: a key the
 * table holds is updated in the fields the file fills when something changed, a new key is
 * added, a key twice in the file keeps its last row, and a row without a key is skipped and
 * counted. No record trigger fires for any of it (the writes carry no origin).
 *
 * ALL OR NOTHING, as far as a database without one long transaction allows: when a batch fails
 * (a quota, a refused value, the database away), every row this file ADDED is deleted again and
 * the file is reported, so a half-imported file never looks complete. Rows a keyed import UPDATED
 * before the failure keep their new values; importing the file again brings the rest in line
 * (an upsert is idempotent).
 *
 * NO ROW TWICE AFTER AN INTERRUPTION. Every file is an attempt with a log entry, written before its
 * first row and kept fresh by a heartbeat; the rows it adds are tagged with it in the row ledger,
 * and the next attempt at the same file first removes what an attempt a crash cut off added
 * (mailboxFileImportAttempt.mts).
 *
 * DERIVE RULES. When the table has `derive` rules, every batch goes through them after its columns
 * are mapped and before it is compared with what the table holds (mailboxFileImportRows.mts). A rule
 * that fails on a row leaves its target empty and is counted (`deriveErrors`), it never fails the
 * file. Rows a `link` rule adds to another table are tallied apart: a file that fails takes them
 * back after its own rows, and removing rows missing from the file never touches them. Writes pass derive 'details' (recordDerive.mts).
 * Every delete of the import (a file taken back, rows missing from the file) takes the details rows
 * of the rows it deletes along, in the same batch (actionExecutor/detailsDeletes.mts).
 *
 * THE ROW FILTER (`fileImport.rowFilter`, mailboxFileImportFilter.mts): a row it leaves out is never
 * written (counted as `filtered`, failures as `filterErrors`); the room check then runs per batch.
 *
 * REMOVING ROWS MISSING FROM THE FILE (`fileImport.removeMissing`). Only after the whole file was
 * read and written, and only rows this connector's import inserted earlier (the row ledger in
 * stores/studioAppData/mailFileImports.mts): a row a person added by hand is never removed.
 */

import { createRequire } from 'node:module';
import type { FileImportConfig, ImportTable } from './mailboxFileImport.mts';
import type { DeriveSessionOpts } from './derive/deriveSession.mts';
import type { AttachmentRef, ImportCounts } from '../stores/studioAppData/mailFileImports.mts';
import type { UpsertResult } from './actionExecutor/upsertByKey.mts';
import type { DeriveFailure } from './derive/deriveCompile.mts';
import { clearEarlierAttempts, heartbeat, settle, startAttempt, type Attempt } from './mailboxFileImportAttempt.mts';
import { rowDeriver, tableRows } from './mailboxFileImportRows.mts';
import { filterCounts, filterTally, openRowFilter, type FilterTally } from './mailboxFileImportFilter.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: ImportTable[]; connectors?: Obj[] };
type Viewer = { id: string; role: string };
type Cell = string | number | boolean | Date | null;
type ImportError = Error & { status?: number; code?: string; limit?: number; total?: number };

/** Rows per write batch. */
export const WRITE_BATCH = 1000;

/** The import log and row ledger, as the write needs them (stores/studioAppData/mailFileImports.mts). */
export type ImportLogStore = {
    start: (appId: string, connectorId: string, ownerUserId: string, e: { file: string; ref?: AttachmentRef | null; total: number }) => Promise<string>;
    progress: (id: string, rows: number) => Promise<void>;
    addRows: (appId: string, connectorId: string, tableId: string, ids: string[], tag?: { attempt: string; fileRef: string } | null) => Promise<void>;
    rowIds: (appId: string, connectorId: string, tableId: string) => Promise<string[]>;
    dropRows: (appId: string, connectorId: string, ids: string[]) => Promise<void>;
    earlierAttemptRows: (appId: string, connectorId: string, fileRef: string, attempt: string) => Promise<string[]>;
    settleAttempts: (appId: string, connectorId: string, fileRef: string, keep: boolean, attempt: string | null) => Promise<void>;
};

export type WriteDeps = {
    writeRecordBatch: (app: App, model: Model, table: ImportTable, rows: Obj[], opts: { viewer: Viewer; multiRow?: boolean; derive?: boolean | 'details' }) => Promise<unknown[]>;
    upsertRows?: (app: App, model: Model, table: ImportTable, rows: Obj[], opts: { keyFields: string[]; viewer: Viewer; dryRun?: boolean; seen?: Set<string>; derive?: boolean | 'details'; beforeWrite?: (newRows: number) => Promise<void> }) => Promise<UpsertResult>;
    ensureKeyIndex?: (app: App, table: ImportTable, keyFields: string[] | null) => Promise<unknown>;
    /** `model`: the app's data model, so the details rows of a details table go with the rows. */
    deleteRows?: (app: App, table: ImportTable, ids: string[], model?: Model) => Promise<number>;
    /** Rows the table holds now and the most it may hold (0 = no limit). */
    tableRoom?: (app: App, table: ImportTable) => Promise<{ rows: number; cap: number }>;
    /** The log and ledger; null turns progress and removal off (a test of the write alone). */
    importLog?: ImportLogStore | null;
    /** The clock of the heartbeat, in ms (Date.now; a test moves it). */
    now?: () => number;
    /**
     * Refreshes the claim on the connector's sync the import runs in, each time the attempt writes
     * its entry (mailboxFileImportAttempt.mts); absent outside a sync ("Import again").
     */
    keepClaim?: (() => Promise<unknown>) | null;
    /** The key lookup a `link` derive rule finds its linked rows with (the real compiler and store when absent). */
    compileKeyIndex?: (table: ImportTable, column: string, keys: string[], filter: unknown) => { sql: string; params: unknown[] };
    query?: (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<unknown>;
    /** Opens the sandbox session of the table's `code` derive rules (a test hands in its own). */
    openDeriveCode?: NonNullable<DeriveSessionOpts['deps']>['openCode'];
};

/** Reads a file whole, handing its rows over in batches; with null only counts them. */
export type SheetReader = (onBatch: ((rows: Cell[][], header: Cell[]) => Promise<void>) | null) => Promise<{ header: Cell[]; rows: number; sheet: string | null }>;

export type FileTarget = { app: App; model: Model; connectorId: string; table: ImportTable; fi: FileImportConfig; file: string; ref: AttachmentRef | null };
export type FileOutcome = { rows: number; counts: ImportCounts; unreadableCells: number; entryId: string | null };

/** A file's problem; `limit` and `total` are the numbers its sentence names (the log shows them translated). */
function problemError(code: string, message: string, numbers: { limit?: number; total?: number } = {}): ImportError {
    return Object.assign(new Error(message), { code, status: 422, ...numbers });
}

/** More rows than the import's own cap. */
export function tooManyRows(total: number, maxRows: number): ImportError {
    return problemError('too_many_rows', `The file has ${fmt(total)} rows and the import takes at most ${fmt(maxRows)}. Your administrator can raise the limit (STUDIO_MAIL_IMPORT_MAX_ROWS).`, { limit: maxRows, total });
}

const fmt = (n: number): string => n.toLocaleString('en-US');
const ownerOf = (app: App): Viewer => ({ id: app.userId, role: 'owner' });

// ── The default seams ───────────────────────────────────────────────────────

function upsertMod() {
    return nodeRequire('./actionExecutor/upsertByKey.mts') as typeof import('./actionExecutor/upsertByKey.mts');
}

/** Delete exactly these rows as the owner, their details rows along (actionExecutor/detailsDeletes.mts deleteOwnRows). */
function defaultDeleteRows(app: App, table: ImportTable, ids: string[], model: Model = {}): Promise<number> {
    return (nodeRequire('./actionExecutor/detailsDeletes.mts') as typeof import('./actionExecutor/detailsDeletes.mts')).deleteOwnRows(app, model, table as never, ids);
}

async function defaultTableRoom(app: App, table: ImportTable): Promise<{ rows: number; cap: number }> {
    const { getRowCounts } = nodeRequire('../stores/studioAppDataStore') as { getRowCounts: (a: string, o: string) => Promise<Record<string, unknown>> };
    const { DATA_LIMITS } = nodeRequire('../core/dataEngine/dataModel/vocabulary') as { DATA_LIMITS: { MAX_ROWS_PER_TABLE: number } };
    const counts = await getRowCounts(app.id, app.userId);
    return { rows: Math.max(0, Number(counts?.[table.key]) || 0), cap: DATA_LIMITS.MAX_ROWS_PER_TABLE };
}

function resolved(deps: WriteDeps) {
    return {
        writeRecordBatch: deps.writeRecordBatch,
        upsertRows: deps.upsertRows || ((app: App, model: Model, table: ImportTable, rows: Obj[], o: Parameters<NonNullable<WriteDeps['upsertRows']>>[4]) => upsertMod().upsertRowsByKey(app, model, table as never, rows, o)),
        ensureKeyIndex: deps.ensureKeyIndex || ((app: App, table: ImportTable, keys: string[] | null) => upsertMod().ensureKeyIndex(app, table as never, keys)),
        deleteRows: deps.deleteRows || defaultDeleteRows,
        tableRoom: deps.tableRoom || defaultTableRoom,
        importLog: deps.importLog === undefined ? lazyLogStore() : deps.importLog,
        now: deps.now || Date.now,
        keepClaim: deps.keepClaim || null,
        compileKeyIndex: deps.compileKeyIndex,
        query: deps.query,
        openDeriveCode: deps.openDeriveCode,
    };
}

/** The real import log, opened only when a large file or a removal needs it. */
function lazyLogStore(): ImportLogStore {
    const store = (): ImportLogStore => (nodeRequire('../stores/studioAppData/mailFileImports.mts') as { mailFileImportStore: () => ImportLogStore }).mailFileImportStore();
    return {
        start: (...a) => store().start(...a),
        progress: (...a) => store().progress(...a),
        addRows: (...a) => store().addRows(...a),
        rowIds: (...a) => store().rowIds(...a),
        dropRows: (...a) => store().dropRows(...a),
        earlierAttemptRows: (...a) => store().earlierAttemptRows(...a),
        settleAttempts: (...a) => store().settleAttempts(...a),
    };
}

type Seams = ReturnType<typeof resolved>;

/** The key fields of the setting that are fields of the table. */
export function keyFieldsOf(fi: FileImportConfig, table: ImportTable): string[] {
    const keys = Array.isArray(fi.matchOn) ? fi.matchOn : [];
    const fields = new Set((table.fields || []).map((f) => f.key));
    return keys.filter((k) => fields.has(k));
}

// ── Pass one: count and check ───────────────────────────────────────────────

type Plan = { header: Cell[]; total: number; sheet: string | null; plan: import('./mailboxFileImport.mts').ColumnPlan };

async function firstPass(read: SheetReader, target: FileTarget, maxRows: number): Promise<Plan> {
    const { planColumns } = nodeRequire('./mailboxFileImport.mts') as typeof import('./mailboxFileImport.mts');
    const first = await read(null);
    if (maxRows > 0 && first.rows > maxRows) {
        throw tooManyRows(first.rows, maxRows);
    }
    const plan = planColumns(first.header, target.table, target.fi.columns);
    if (!plan.byField.size) throw problemError('no_matching_columns', 'None of the columns in the file match a field of the table.');
    const unkeyed = keyFieldsOf(target.fi, target.table).filter((k) => !plan.byField.has(k));
    if (unkeyed.length) {
        const names = unkeyed.map((k) => target.table.fields?.find((f) => f.key === k)?.name || k);
        throw problemError('key_column_missing', `The file has no column for ${names.map((n) => `"${n}"`).join(', ')}, which rows are matched on.`);
    }
    return { header: first.header, total: first.rows, sheet: first.sheet, plan };
}

/** A keyless import adds every row: refuse up front when the table cannot hold them. */
async function assertRoom(target: FileTarget, total: number, keyed: boolean, seams: Seams): Promise<void> {
    if (keyed || openRowFilter(target.fi)) return;      // new keys, or the rows a filter keeps, are known only while writing: the quota checks each batch
    const room = await seams.tableRoom(target.app, target.table);
    if (room.cap > 0 && room.rows + total > room.cap) {
        throw problemError('table_full', `The file has ${fmt(total)} rows and the table holds at most ${fmt(room.cap)} (it has ${fmt(room.rows)} already). Your administrator can raise the limit (STUDIO_APP_MAX_ROWS_PER_TABLE).`, { limit: room.cap, total });
    }
}

// ── Pass two: write ─────────────────────────────────────────────────────────

type Tally = {
    inserted: string[]; touched: Set<string> | null; updated: number; unchanged: number; folded: number; emptyKeys: number; unreadableCells: number; done: number;
    /** Rule failures (one per row and rule), the rows the link rules added to other tables (per table id), what the row filter did. */
    deriveErrors: number; deriveFailures: DeriveFailure[]; linked: Map<string, string[]>; filter: FilterTally | null;
};

function newTally(removeMissing: boolean): Tally {
    return { inserted: [], touched: removeMissing ? new Set() : null, updated: 0, unchanged: 0, folded: 0, emptyKeys: 0, unreadableCells: 0, done: 0, deriveErrors: 0, deriveFailures: [], linked: new Map(), filter: null };
}

const fileExtra = (fi: FileImportConfig, file: string): Obj => (fi.fileNameField ? { [fi.fileNameField]: file } : {});

/** The rows of a keyed batch about to be added must fit the table: the cap holds exactly. */
function newRowsFit(target: FileTarget, total: number, seams: Seams) {
    return async (newRows: number): Promise<void> => {
        if (!newRows) return;
        const room = await seams.tableRoom(target.app, target.table);
        if (room.cap > 0 && room.rows + newRows > room.cap) {
            throw problemError('table_full_new', `The table holds at most ${fmt(room.cap)} rows (it has ${fmt(room.rows)}) and the new rows of the file do not fit. Your administrator can raise the limit (STUDIO_APP_MAX_ROWS_PER_TABLE).`, { limit: room.cap, total });
        }
    };
}

type BatchCtx = { seams: Seams; tally: Tally; seen: Set<string>; attempt: Attempt; total: number };

/** Note the rows a batch added in the ledger, tagged with the attempt (see the header). */
async function noteAdded(target: FileTarget, ids: string[], ctx: BatchCtx): Promise<void> {
    const log = ctx.seams.importLog;
    const { entryId, fileRef } = ctx.attempt;
    if (!log || !entryId || !fileRef || !ids.length) return;
    await log.addRows(target.app.id, target.connectorId, target.table.id, ids, { attempt: entryId, fileRef });
}

/** Write one batch of mapped rows; the tally grows by what it did. */
async function writeBatch(target: FileTarget, values: Obj[], keyFields: string[], ctx: BatchCtx): Promise<void> {
    const { app, model, table } = target;
    const { seams, tally } = ctx;
    if (!keyFields.length) {
        if (tally.filter) await newRowsFit(target, ctx.total, seams)(values.length);
        const ids = (await seams.writeRecordBatch(app, model, table, values, { viewer: ownerOf(app), multiRow: true, derive: 'details' })).map(String);
        tally.inserted.push(...ids);
        await noteAdded(target, ids, ctx);
        return;
    }
    const r = await seams.upsertRows(app, model, table, values, { keyFields, viewer: ownerOf(app), seen: ctx.seen, derive: 'details', beforeWrite: newRowsFit(target, ctx.total, seams) });
    tally.inserted.push(...r.inserted.map(String));
    await noteAdded(target, r.inserted.map(String), ctx);
    tally.updated += r.updated;
    tally.unchanged += r.unchanged;
    tally.folded += r.folded;
    tally.emptyKeys += r.emptyKeys;
    if (tally.touched) for (const id of r.matchedIds) tally.touched.add(id);
}

async function secondPass(read: SheetReader, target: FileTarget, p: Plan, ctx: { seams: Seams; tally: Tally; attempt: Attempt }): Promise<void> {
    const keyFields = keyFieldsOf(target.fi, target.table);
    const shape = { plan: p.plan, extra: fileExtra(target.fi, target.file), filter: openRowFilter(target.fi) };
    const seen = new Set<string>();
    const beat = heartbeat(ctx.attempt, ctx.seams);
    const derive = rowDeriver(target, ctx.seams, { added: ctx.tally.linked });
    try {
        await read(async (rows, header) => {
            const { values, unreadableCells } = await tableRows(rows, target.table, { ...shape, header }, derive);
            ctx.tally.unreadableCells += unreadableCells;
            ctx.tally.deriveErrors = derive.errors();
            ctx.tally.deriveFailures = derive.failures();
            ctx.tally.filter = filterTally(shape.filter);
            await writeBatch(target, values, keyFields, { seams: ctx.seams, tally: ctx.tally, seen, attempt: ctx.attempt, total: p.total });
            ctx.tally.done += rows.length;
            await beat(ctx.tally.done);
        });
    } finally {
        derive.close();
    }
}

/**
 * Take back the rows this file added, and forget them in the ledger. Answers whether that
 * worked; when it did not (the database is away), the rows stay tagged with the attempt, the
 * entry says how far the file got, and the next attempt at the file removes them first.
 */
async function rollBack(target: FileTarget, tally: Tally, seams: Seams): Promise<boolean> {
    try {
        if (tally.inserted.length) {
            await seams.deleteRows(target.app, target.table, tally.inserted, target.model);
            if (seams.importLog) await seams.importLog.dropRows(target.app.id, target.connectorId, tally.inserted);
        }
        await rollBackLinked(target, tally, seams);
        return true;
    } catch {
        return false;
    }
}

/**
 * The rows the link rules added to other tables, after the file's own rows are gone (nothing
 * points at them any more). A row a keyed import UPDATED before the failure may still point at
 * one: it then points at nothing until the file is imported again, which makes the row anew.
 */
async function rollBackLinked(target: FileTarget, tally: Tally, seams: Seams): Promise<void> {
    for (const [tableId, ids] of tally.linked) {
        const linked = (target.model.tables || []).find((t) => t && t.id === tableId);
        if (linked && ids.length) await seams.deleteRows(target.app, linked, ids, target.model);
    }
}

/** What a failed write leaves, for the entry to say: how far it got and whether its added rows are gone. */
function failure(e: unknown, attempt: Attempt, tally: Tally, total: number, rolledBack: boolean): ImportError {
    return Object.assign(e as ImportError, { entryId: attempt.entryId, partial: { done: tally.done, total, updated: tally.updated, rolledBack } });
}

/** After a complete write: the rows earlier imports of this connector added that the file no longer has. */
async function removeMissing(target: FileTarget, tally: Tally, seams: Seams): Promise<number> {
    const log = seams.importLog;
    if (!target.fi.removeMissing || !log) return 0;
    const { app, connectorId, table } = target;
    const keep = tally.touched || new Set<string>();
    for (const id of tally.inserted) keep.add(id);
    const gone = (await log.rowIds(app.id, connectorId, table.id)).filter((id) => !keep.has(id));
    const removed = gone.length ? await seams.deleteRows(app, table, gone, target.model) : 0;
    if (gone.length) await log.dropRows(app.id, connectorId, gone);
    return removed;
}

function countsOf(total: number, tally: Tally, removed: number): ImportCounts {
    return {
        total, inserted: tally.inserted.length, updated: tally.updated, unchanged: tally.unchanged,
        removed, folded: tally.folded, emptyKeys: tally.emptyKeys, deriveErrors: tally.deriveErrors,
        ...(tally.deriveFailures.length ? { deriveFailures: tally.deriveFailures } : {}),
        ...filterCounts(tally.filter),
    };
}

/**
 * Import one file into the table. Answers what it wrote, or throws a problem (status 422 with a
 * code) or an error the caller treats as passing.
 */
export async function importFile(read: SheetReader, target: FileTarget, opts: { maxRows: number; deps: WriteDeps }): Promise<FileOutcome> {
    const seams = resolved(opts.deps);
    const keyFields = keyFieldsOf(target.fi, target.table);
    const p = await firstPass(read, target, opts.maxRows);
    await assertRoom(target, p.total, keyFields.length > 0, seams);
    // The lookup index for the key; an import without one drops an index an earlier key left behind.
    await seams.ensureKeyIndex(target.app, target.table, keyFields.length ? keyFields : null);
    const attempt = await startAttempt(target, p.total, seams);
    await clearEarlierAttempts(target, attempt, keyFields.length > 0, seams);
    const tally = newTally(Boolean(target.fi.removeMissing));
    try {
        await secondPass(read, target, p, { seams, tally, attempt });
    } catch (e) {
        throw failure(e, attempt, tally, p.total, await rollBack(target, tally, seams));
    }
    const removed = await removeMissing(target, tally, seams);
    await settle(target, attempt, tally.inserted, seams);
    const counts = countsOf(p.total, tally, removed);
    return { rows: counts.inserted + counts.updated, counts, unreadableCells: tally.unreadableCells, entryId: attempt.entryId };
}

/**
 * What importing the file would do, without writing: the counts of new, changed, unchanged and
 * removed rows (a keyed import looks every key up; a keyless one adds every row).
 */
export async function dryRunCounts(read: SheetReader, target: FileTarget, deps: WriteDeps): Promise<ImportCounts> {
    const seams = resolved(deps);
    const { planColumns } = nodeRequire('./mailboxFileImport.mts') as typeof import('./mailboxFileImport.mts');
    const keyFields = keyFieldsOf(target.fi, target.table);
    const tally = newTally(Boolean(target.fi.removeMissing));
    const seen = new Set<string>();
    const derive = rowDeriver(target, deps, { dryRun: true });
    const filter = openRowFilter(target.fi);
    let total = 0;
    let wouldAdd = 0;
    // The derive session (a code rule's sandbox slot and isolate) is closed however the dry run ends.
    try {
        await read(async (rows, header) => {
            const { values } = await tableRows(rows, target.table, { plan: planColumns(header, target.table, target.fi.columns), filter, header }, derive);
            total += rows.length;
            if (!keyFields.length) { wouldAdd += values.length; return; }
            const r = await seams.upsertRows(target.app, target.model, target.table, values, { keyFields, viewer: ownerOf(target.app), dryRun: true, seen });
            wouldAdd += r.wouldInsert;
            for (const k of ['updated', 'unchanged', 'folded', 'emptyKeys'] as const) tally[k] += r[k];
            if (tally.touched) for (const id of r.matchedIds) tally.touched.add(id);
        });
        let removed = 0;
        if (target.fi.removeMissing && seams.importLog) {
            const keep = tally.touched || new Set<string>();
            removed = (await seams.importLog.rowIds(target.app.id, target.connectorId, target.table.id)).filter((id) => !keep.has(id)).length;
        }
        return { total, inserted: wouldAdd, updated: tally.updated, unchanged: tally.unchanged, removed, folded: tally.folded, emptyKeys: tally.emptyKeys, deriveErrors: derive.errors(), ...filterCounts(filterTally(filter)) };
    } finally {
        derive.close();
    }
}
