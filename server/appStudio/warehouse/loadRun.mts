/**
 * A load run: the rows of one source into its raw table, page by page, chunk by chunk, through
 * the bulk write guard (bulkWriteGuard.mts). The data job kind `load` (registered at the end).
 *
 * RESUMING. Every chunk commits with the source's checkpoint (`_bf_load_state`: the run, the
 * page to read next and the highest cursor value seen), and the checkpoint moves only with the
 * LAST chunk of a page. A run that stops anywhere (the server is stopped, or killed in the middle
 * of a chunk) is claimed again from the queue and goes on from the page after the last one that
 * committed whole: a page read twice changes nothing (the upsert writes a row only when its hash
 * changed), so there are no duplicate rows and no gaps. The checkpoint also keeps where the run
 * started (`since`), so a resumed incremental run asks the source for the same rows; the cursor of
 * the last FINISHED run stays in the checkpoint until a run finishes, so a run that fails for good
 * leaves the next one where the last good one ended.
 *
 * STRATEGIES. `full` and `append` read every page; `incremental` asks the source for rows from
 * the cursor of the last finished run minus `overlapSeconds` (the key breaks ties, so rows with
 * the same time stamp or a late commit at the source are not lost), and keeps the highest cursor
 * value it saw for the next run.
 *
 * A RUN CUT SHORT (`paging.maxPages`) ends `truncated`: the checkpoint keeps the next page, and
 * the next run of the source goes on from there with the same `since`. The cursor moves only when
 * the last page is in, and a run that did not read the source from its first page to its last
 * never reconciles (rows it did not read are not rows the source no longer has).
 *
 * WHAT STOPS A RUN. A source row without its key is a reject (the key field, the cell text); a
 * source whose rows miss a key column altogether fails the run (`key_missing`). Past a quota the
 * run stops with the sentence that names the env value (`warehouse_quota_exceeded`); the chunks
 * before it stay. A source that asks to wait (429, 503, Retry-After) puts the run back in the
 * queue for that long (at most STUDIO_WH_MAX_ATTEMPTS times).
 */

import { createRequire } from 'node:module';

import { isRawTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import type { ClaimedJob, RunCounts } from '../../stores/studioAppData/dataJobQueue.mts';
import { realGuardDeps, writeChunk, type Checkpoint, type GuardApp, type GuardDeps, type GuardRow, type GuardTable } from './bulkWriteGuard.mts';
import { purgeExpiredIn, type TxRun } from './erase.mts';
import { ensureHiddenTables } from './hiddenTables.mts';
import { registerJobKind, type JobAnswer, type JobRunContext } from './jobKinds.mts';
import { pageLimitReached, pagingOf } from './paging.mts';
import { WarehouseQuotaError } from './quota.mts';
import { runLogError } from './runProblem.mts';
import { DeleteGuardError, ensureSeenTable, reconciles, reconcileTable } from './reconcile.mts';
import { REJECT_REASONS, keyOfRow, mapRow, rawFieldsOf, type RawField, type Reject } from './rawRows.mts';
import { FILE_ROW_NUMBER, tombstoneTest } from './fileSourceRules.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type LoadApp = GuardApp & { name?: string };
/** One page of a source; `renamed`: the columns whose name the table keeps for itself, and the key each got (sourceKeys.mts). */
export type SourcePage = { rows: Obj[]; next: string | null; renamed?: Array<{ from: string; to: string }> };
/** Reads one page of the source: `page` is the token the previous page gave (null: the first), `since` the cursor to start from. */
export type SourceReader = (page: string | null, since: string | null) => Promise<SourcePage>;
export type LoadState = { run: string; cursor: string | null; page: string | null; done: boolean };

export interface LoadDeps {
    getApp(appId: string): Promise<LoadApp | null>;
    getModel(app: LoadApp): Promise<Obj | null>;
    guard(model: Obj): GuardDeps;
    reader(connector: Obj, app: LoadApp, load: Obj): SourceReader;
    /** A statement runner in one app transaction (for the hidden tables and the checkpoint read). */
    transaction<T>(app: LoadApp, fn: (run: TxRun) => Promise<T>): Promise<T>;
    /** The ids of the app's data jobs still queued or running (their seen keys stay); absent: only this run's. */
    liveRuns?(appId: string): Promise<ReadonlySet<string>>;
}

/** Rows per chunk (STUDIO_WH_CHUNK_ROWS, default 5000). */
export function chunkRows(): number {
    return envInt('STUDIO_WH_CHUNK_ROWS', 5000, { min: 1 });
}

/** How often a run is claimed before it fails (STUDIO_WH_MAX_ATTEMPTS, default 5; 0: no limit). */
export function maxAttempts(): number {
    return envInt('STUDIO_WH_MAX_ATTEMPTS', 5, { min: 0 });
}

const fail = (errorCode: string, error: string, counts: RunCounts): JobAnswer => ({ status: 'failed', errorCode, error, ...counts });

/**
 * The page kept in the checkpoint: the token of the page to read next, the highest cursor value
 * seen so far, the pages this run read, where the read started (`since`), whether the next run
 * goes on from here (`carry`: a run cut short by maxPages) and whether this run went on from one
 * (`carried`: it did not read the first pages, so it never reconciles, a resume of it neither).
 */
type Packed = { token: string | null; max: string | null; pages: number; since: string | null; carry: boolean; carried: boolean };
function packPage(p: Packed): string {
    return JSON.stringify({ t: p.token, m: p.max, n: p.pages, s: p.since, c: p.carry, k: p.carried });
}
function unpackPage(page: string | null): Packed | null {
    if (!page) return null;
    try {
        const v = JSON.parse(page) as { t?: unknown; m?: unknown; n?: unknown; s?: unknown; c?: unknown; k?: unknown };
        const txt = (x: unknown) => (typeof x === 'string' ? x : null);
        return { token: txt(v.t), max: txt(v.m), pages: Number.isInteger(v.n) ? v.n as number : 0, since: txt(v.s), carry: v.c === true, carried: v.k === true };
    } catch {
        return null;
    }
}

function laterCursor(a: string | null, b: unknown, kind: string): string | null {
    if (b === null || b === undefined || b === '') return a;
    const s = b instanceof Date ? b.toISOString() : String(b);
    if (a === null) return s;
    if (kind === 'number') return Number(s) > Number(a) ? s : a;
    if (kind === 'timestamp') return Date.parse(s) > Date.parse(a) ? s : a;
    return s > a ? s : a;
}

/** Where an incremental run starts: the cursor of the last finished run, less the overlap. */
function sinceOf(cursor: string | null, load: Obj): string | null {
    const c = isObject(load.cursor) ? load.cursor : null;
    if (!c || cursor === null || load.strategy !== 'incremental') return null;
    const overlap = Number(c.overlapSeconds) || 0;
    if (c.kind === 'timestamp' && overlap > 0) {
        const t = Date.parse(cursor);
        return Number.isFinite(t) ? new Date(t - overlap * 1000).toISOString() : cursor;
    }
    if (c.kind === 'number' && overlap > 0) return String(Number(cursor) - overlap);
    return cursor;
}

async function readState(run: TxRun, sourceId: string): Promise<LoadState | null> {
    const { rows } = await run('SELECT run, cursor, page, done FROM "_bf_load_state" WHERE source_id = ?', [sourceId]);
    const r = rows[0];
    return r ? { run: String(r.run), cursor: typeof r.cursor === 'string' ? r.cursor : null, page: typeof r.page === 'string' ? r.page : null, done: r.done === true } : null;
}

type Plan = { app: LoadApp; model: Obj; connector: Obj; load: Obj; table: GuardTable & { subjectFields?: unknown } };

/** The app, model, source and raw table of a job, or the outcome that it cannot run. */
async function planOf(job: ClaimedJob, deps: LoadDeps): Promise<Plan | { gone: string }> {
    const app = await deps.getApp(job.appId);
    if (!app) return { gone: 'The app of this load no longer exists.' };
    const model = await deps.getModel(app);
    const conns = isObject(model) && Array.isArray(model.connectors) ? model.connectors as unknown[] : [];
    const connector = conns.find((c): c is Obj => isObject(c) && c.id === job.sourceId && isObject(c.load));
    if (!model || !connector) return { gone: 'The source of this load is no longer in the data model.' };
    const load = connector.load as Obj;
    const tables = Array.isArray(model.tables) ? model.tables as unknown[] : [];
    const t = tables.find((x): x is Obj => isObject(x) && x.id === load.target && isRawTable(x));
    if (!t) return { gone: 'The raw table of this source is no longer in the data model.' };
    const fields: RawField[] = rawFieldsOf(t, load);
    return { app, model, connector, load, table: { id: String(t.id), key: String(t.key), fields, subjectFields: t.subjectFields } };
}

/**
 * A run's counts and where it is: the highest cursor value seen, the start of its read (`since`),
 * its table of seen keys, whether it went on from a run cut short (`carried`: it did not read the
 * first pages) and whether it was cut short itself (`truncated`).
 */
type Progress = RunCounts & {
    max: string | null; since: string | null; first: boolean; seenTable: string | null; carried: boolean; truncated: boolean;
};

/** The counts of a run, for its answer. */
function stripProgress(p: Progress): RunCounts & { max: string | null } {
    return { rowsIn: p.rowsIn, inserted: p.inserted, updated: p.updated, deleted: p.deleted, rejected: p.rejected, max: p.max };
}

/** The row number a file source gives each row (fileSource.mts), or null. */
const rowNumberOf = (row: Obj): number | null => (typeof row[FILE_ROW_NUMBER] === 'number' ? row[FILE_ROW_NUMBER] as number : null);

/** The source rows of one page as guard rows, rejects, and the keys the source marked as deleted. */
function pageRows(rows: Obj[], plan: Plan): { rows: GuardRow[]; rejects: Reject[]; keys: string[]; tombstones: string[] } {
    const keyFields = (plan.load.key as unknown[]).map(String);
    const deleted = tombstoneTest(plan.load);
    const out: GuardRow[] = [];
    const rejects: Reject[] = [];
    const keys: string[] = [];
    const tombstones: string[] = [];
    for (const row of rows) {
        const key = keyOfRow(row, keyFields);
        if (key === null) {
            const empty = keyFields.find((k) => row[k] === null || row[k] === undefined || row[k] === '') || keyFields[0];
            rejects.push({ rowKey: '', field: empty, cellText: '', reason: REJECT_REASONS.key_empty });
            continue;
        }
        keys.push(key);
        if (deleted(row)) { tombstones.push(key); continue; }
        const mapped = mapRow(plan.table.fields, row, key);
        if ('rejects' in mapped) rejects.push(...withSubjects(mapped.rejects, plan.table.subjectFields, row));
        else out.push({ key, values: mapped.values, rowNumber: rowNumberOf(row) });
    }
    return { rows: out, rejects, keys, tombstones };
}

/** The rejects of a row with the texts of its subject fields, so the write guard can leave out an erased person's. */
function withSubjects(rejects: readonly Reject[], subjectFields: unknown, row: Obj): Reject[] {
    const fields = Array.isArray(subjectFields) ? subjectFields.filter((f): f is string => typeof f === 'string') : [];
    if (!fields.length) return [...rejects];
    const subjects = fields.map((f) => row[f]).filter((v) => typeof v === 'string' || typeof v === 'number').map(String);
    return rejects.map((r) => ({ ...r, subjects }));
}

/** One run in progress: its job, plan, counts, guard and the worker's handle. */
type RunCtx = { job: ClaimedJob; plan: Plan; p: Progress; guard: GuardDeps; ctx: JobRunContext };

/**
 * Write one page in chunks; the last chunk carries the checkpoint (`cp`: where the source is after
 * this page; its cursor null while the run is not finished, so the last finished run's stays).
 * Answers false when the claim is lost.
 */
async function writePage(r: RunCtx, page: SourcePage, cp: Omit<Checkpoint, 'sourceId'>): Promise<boolean> {
    const { job, plan, p } = r;
    const { rows, rejects, keys, tombstones } = pageRows(page.rows, plan);
    const size = chunkRows();
    const chunks = Math.max(1, Math.ceil(rows.length / size));
    for (let i = 0; i < chunks; i++) {
        const last = i === chunks - 1;
        const slice = rows.slice(i * size, (i + 1) * size);
        const out = await writeChunk(plan.app, plan.table, slice, {
            run: job.jobId, sourceId: job.sourceId, ensure: p.first, seenTable: p.seenTable,
            rejects: last ? rejects : [], sourceKeys: last ? keys : [], tombstones: last ? tombstones : [],
            checkpoint: last ? { sourceId: String(job.sourceId), ...cp } : null,
        }, r.guard);
        p.first = false;
        p.inserted += out.inserted; p.updated += out.updated; p.rejected += out.rejected; p.deleted += out.deleted ?? 0;
        if (!(await r.ctx.beat(p))) return false;
    }
    return true;
}

type Start = { token: string | null; pages: number };

/**
 * Where a run starts: this run's own checkpoint (a resume), the page a run cut short left for the
 * next one (a carry), or the first page. A fresh incremental read starts at the cursor of the last
 * finished run; a resume or a carry keeps the `since` it started with.
 */
async function startOf(job: ClaimedJob, plan: Plan, p: Progress, deps: LoadDeps): Promise<Start> {
    const keep = deps.liveRuns ? await deps.liveRuns(plan.app.id) : new Set<string>();
    const start = await deps.transaction(plan.app, async (run) => {
        await ensureHiddenTables(run);
        await purgeExpiredIn(run, undefined, new Set([...keep, job.jobId]));
        const at = resumeFrom(await readState(run, String(job.sourceId)), job, plan.load, p);
        if (reconciles(plan.load) && !p.carried) p.seenTable = await ensureSeenTable(run, job.jobId);
        return at;
    });
    p.first = false;
    return start;
}

/** Set the run's progress from the source's checkpoint (the rules in startOf), and answer the page to read first. */
function resumeFrom(state: LoadState | null, job: ClaimedJob, load: Obj, p: Progress): Start {
    const lastCursor = state?.cursor ?? null;
    const { own, carry } = checkpointOf(state, job.jobId);
    const from = own || carry;
    if (!from) {
        Object.assign(p, { carried: false, max: lastCursor, since: sinceOf(lastCursor, load) });
        return { token: null, pages: 0 };
    }
    Object.assign(p, { carried: carry !== null || from.carried, max: from.max, since: from.since });
    if (own) Object.assign(p, job.counts);
    return { token: from.token, pages: own ? own.pages : 0 };
}

/** This run's own checkpoint (a resume), or the one a run cut short left for the next (a carry). */
function checkpointOf(state: LoadState | null, jobId: string): { own: Packed | null; carry: Packed | null } {
    const packed = state && !state.done ? unpackPage(state.page) : null;
    if (!packed) return { own: null, carry: null };
    if (state?.run === jobId) return { own: packed, carry: null };
    return { own: null, carry: packed.carry ? packed : null };
}

/** The key fields a page's rows miss altogether (a source without the load's key). */
function missingKeyFields(rows: Obj[], load: Obj): string[] {
    const keyFields = (load.key as unknown[]).map(String);
    return rows.length ? keyFields.filter((k) => !rows.some((row) => isObject(row) && k in row)) : [];
}

/** The checkpoint after a page: the end of the read, a run cut short (the next run goes on), or the page to read next. */
function checkpointAfter(p: Progress, next: string | null, pages: number, end: boolean): Omit<Checkpoint, 'sourceId'> {
    if (end) return { cursor: p.max, page: null, done: true };
    const packed = { token: next, max: p.max, since: p.since, carried: p.carried };
    if (p.truncated) return { cursor: null, page: packPage({ ...packed, pages: 0, carry: true }), done: false };
    return { cursor: null, page: packPage({ ...packed, pages, carry: false }), done: false };
}

/** Read and write every page from the start; answers what stopped it early, or null when the last page (or maxPages) is in. */
async function readPages(r: RunCtx, read: SourceReader, start: Start): Promise<JobAnswer | null> {
    const { plan, p } = r;
    const cursor = isObject(plan.load.cursor) ? plan.load.cursor : null;
    const paging = pagingOf(plan.load);
    let { token, pages } = start;
    for (;;) {
        if (r.ctx.stopping()) return { requeue: true };
        const page = await read(token, p.since);
        const missing = missingKeyFields(page.rows, plan.load);
        if (missing.length) return fail('key_missing', `The source's rows have no field ${missing.join(', ')}, the key of this load.`, p);
        p.rowsIn += page.rows.length;
        pages += 1;
        if (cursor) for (const row of page.rows) p.max = laterCursor(p.max, row[String(cursor.field)], String(cursor.kind));
        const end = page.next === null || page.next === token;
        p.truncated = !end && pageLimitReached(paging, pages);
        if (!(await writePage(r, page, checkpointAfter(p, page.next, pages, end)))) return { lost: true };
        if (end || p.truncated) return null;
        token = page.next;
    }
}

/** Mark what the source no longer has (a full read from the first page to the last only). */
async function reconcileAfter(r: RunCtx, deps: LoadDeps): Promise<void> {
    const { job, plan, p } = r;
    if (!p.seenTable) return;
    if (p.truncated || p.carried) {
        await dropSeen(plan.app, p, deps);
        return;
    }
    const out = await deps.transaction(plan.app, (run) => reconcileTable(run, plan.table.key, job.jobId));
    p.seenTable = null;
    if ('refused' in out) throw out.refused;
    p.deleted += out.marked;
    if (out.marked) await r.guard.bumpVersion(plan.app, plan.table.key);
}

/** Drop the run's table of seen keys (a run that ends without a reconcile). */
async function dropSeen(app: LoadApp, p: Progress, deps: LoadDeps): Promise<void> {
    const name = p.seenTable;
    if (!name) return;
    await deps.transaction(app, (run) => run(`DROP TABLE IF EXISTS "${name}"`));
    p.seenTable = null;
}

/** Run a claimed load job (the header says how). */
export async function runLoadJob(job: ClaimedJob, ctx: JobRunContext, deps: LoadDeps = realLoadDeps()): Promise<JobAnswer> {
    const p: Progress = { rowsIn: 0, inserted: 0, updated: 0, deleted: 0, rejected: 0, max: null, since: null, first: true, seenTable: null, carried: false, truncated: false };
    const plan = await planOf(job, deps);
    if ('gone' in plan) return fail('source_gone', plan.gone, p);
    let answer: JobAnswer;
    try {
        const start = await startOf(job, plan, p, deps);
        const r: RunCtx = { job, plan, p, guard: deps.guard(plan.model), ctx };
        const stopped = await readPages(r, deps.reader(plan.connector, plan.app, plan.load), start);
        if (stopped) answer = stopped;
        else {
            await reconcileAfter(r, deps);
            answer = { status: 'done', ...stripProgress(p), ...(p.truncated ? { truncated: true } : {}) };
        }
    } catch (e) {
        answer = failureOf(e, job, p);
    }
    // A run that ends in failure keeps no seen keys (one that goes back to the queue goes on with them).
    if ('status' in answer && answer.status === 'failed') await dropSeen(plan.app, p, deps).catch(() => undefined);
    return answer;
}

/** A source that asked to wait (429, 503) puts the run back in the queue, at most STUDIO_WH_MAX_ATTEMPTS times. */
function waitAnswer(err: { status?: number; code?: string; retryAfterMs?: number }, job: ClaimedJob): JobAnswer | null {
    const max = maxAttempts();
    if (!(err?.status === 429 || err?.status === 503) || (max !== 0 && job.attempt >= max)) return null;
    const { backoffMinutes } = nodeRequire('../../core/scheduling/nextRun.js') as { backoffMinutes: (base: number, n: number) => number };
    const delayMs = typeof err.retryAfterMs === 'number' && err.retryAfterMs > 0 ? err.retryAfterMs : backoffMinutes(1, job.attempt) * 60_000;
    return { requeue: true, delayMs, errorCode: err.code || 'source_busy', error: 'The source asked to wait; the load goes on later.' };
}

function failureOf(e: unknown, job: ClaimedJob, p: RunCounts): JobAnswer {
    // Our own refusals: their sentences hold counts and env names, never a value of the source.
    if (e instanceof WarehouseQuotaError || e instanceof DeleteGuardError) return fail(e.code, e.message, p);
    const err = e as { status?: number; code?: string; message?: string; retryAfterMs?: number };
    const wait = waitAnswer(err, job);
    if (wait) return wait;
    // The run log keeps the code and a sentence of ours, never the exception's text (runLogError).
    if (Number.isInteger(err?.status) && typeof err.code === 'string') return fail(err.code, runLogError(err.code, err.message), p);
    // The code (or the kind of error) only: an exception's text can quote what the source sent.
    const kind = typeof err?.code === 'string' && err.code ? err.code : (e instanceof Error ? e.name : 'error');
    (nodeRequire('../../telemetry/log') as { warn: (...a: unknown[]) => void }).warn(`[warehouse] load ${job.jobId} failed (${kind}); the run ends as load_failed.`);
    return fail('load_failed', 'The load failed. Run it again; the rows loaded before this stay.', p);
}


export function realLoadDeps(): LoadDeps {
    return {
        getApp: async (appId) => {
            const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<LoadApp | null> }).getStudioApp(appId);
            return app ? { id: app.id, userId: app.userId, organizationId: app.organizationId ?? null, name: app.name } : null;
        },
        getModel: async (app) => {
            const meta = await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null> }).getDataModel(app.id, app.userId);
            return meta?.model ?? null;
        },
        guard: (model) => realGuardDeps(model),
        // By the source's kind: a connector page by page, a file row by row (sourceReaders.mts).
        reader: (connector, app, load) => (nodeRequire('./sourceReaders.mts') as typeof import('./sourceReaders.mts')).sourceReader(connector, app, load),
        liveRuns: (appId) => (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue().liveJobIds(appId),
        transaction: (app, fn) => (nodeRequire('../../stores/studioAppDbStore') as { transaction: <T>(o: string, a: string, opts: { kind: string }, f: (run: TxRun) => Promise<T>) => Promise<T> }).transaction(app.userId, app.id, { kind: 'load' }, fn),
    };
}

registerJobKind({
    kind: 'load', lane: 'write', owner: 'warehouse load runs (appStudio/warehouse/loadRun.mts)', needsWarehouse: true,
    run: (job, ctx) => runLoadJob(job, ctx),
});
