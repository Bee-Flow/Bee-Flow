/**
 * stores/studioAppData/tableJobs.mts: the long jobs over one app table (studio_app_table_jobs,
 * DDL in ./tableJobsSchema.mts). The first kind is 'derive': the table's derive rules over the
 * rows it already holds (appStudio/derive/deriveBackfill.mts runs it).
 *
 * ONE JOB PER TABLE. `start` answers null when a job for the table is running: the partial unique
 * index refuses the second row, so two server processes asking at once get one job.
 *
 * A JOB THE SERVER STOPPED. A running job writes its row at least every HEARTBEAT_SECONDS. One
 * that has been silent for STALE_SECONDS is no longer running: the next read or start of its
 * table marks it 'interrupted' (its rows so far stay written; running it again finishes the
 * rest, and changes nothing twice). `beat` answers false once that happened, so a job that was
 * only slow stops instead of running beside its successor.
 *
 * THE RULES A JOB RAN WITH. `start` records a hash of the table's rules (`rules_hash`);
 * `lastDoneHash` gives the hash of the newest job that finished, so a reader can tell whether the
 * stored rows were derived with the rules as saved now.
 *
 * STALE MARKS (studio_app_derive_stale, one per table). A write that could not derive its rows
 * marks the table (`markStale`: the first reason and time kept for the order, the time of the
 * newest mark in last_marked_at); the stale pass (appStudio/derive/deriveStalePass.mts) lists the
 * oldest that are not waiting (`listStale`; `deferStale` makes one wait), and a finished job
 * clears the mark when no write marked the table after the job started (`clearStale`, by the
 * database's clock: the job row's started_at against last_marked_at).
 *
 * Only the newest KEEP jobs of a kind over a table are kept here; the runs of the queue (load
 * runs, ./dataJobQueue.mts) are kept STUDIO_WH_RUN_RETENTION_DAYS instead. The rows go with their
 * app (the foreign key).
 */

import { createRequire } from 'node:module';

import type { Queryable } from './actionRuns.mts';

const nodeRequire = createRequire(import.meta.url);

export { TABLE_JOBS_DDL } from './tableJobsSchema.mts';

/** A running job writes its row at least this often. */
export const HEARTBEAT_SECONDS = 20;
/** A running job silent for this long is marked interrupted. */
export const STALE_SECONDS = 120;
const KEEP = 20;
const ERROR_MAX = 300;

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'interrupted' | 'cancelled';
export type JobProgress = { done: number; changed: number; errors: number };
export type TableJob = {
    jobId: string;
    status: JobStatus;
    rows: number;
    done: number;
    changed: number;
    errors: number;
    startedAt: string | null;
    endedAt: string | null;
    error?: string;
};

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' && v ? v : null));
const whole = (v: unknown): number => Math.max(0, Math.floor(Number(v)) || 0);
const STATUSES: readonly string[] = ['queued', 'running', 'done', 'failed', 'interrupted', 'cancelled'];

function jobOf(r: Record<string, unknown>): TableJob {
    const status = STATUSES.includes(String(r.status)) ? (String(r.status) as JobStatus) : 'failed';
    return {
        jobId: String(r.id), status, rows: whole(r.rows), done: whole(r.done), changed: whole(r.changed), errors: whole(r.errors),
        startedAt: iso(r.started_at), endedAt: iso(r.ended_at),
        ...(typeof r.error === 'string' && r.error ? { error: r.error } : {}),
    };
}

export function makeTableJobStore(db: Queryable, { ready = async () => {}, staleSeconds = STALE_SECONDS }: { ready?: () => Promise<unknown>; staleSeconds?: number } = {}) {
    /**
     * Running jobs of the table (null: of every table of the app) that have been silent too long are
     * no longer running. Only the jobs a process started itself (`start`, no claim token): a job the
     * worker claimed from the queue is taken over by the worker instead (dataJobQueue.mts), and goes
     * on from its checkpoint.
     */
    async function interruptStale(appId: string, tableId: string | null): Promise<void> {
        await db.query(
            `UPDATE studio_app_table_jobs SET status = 'interrupted', ended_at = NOW()
              WHERE app_id = $1 AND ($2::text IS NULL OR table_id = $2) AND status = 'running' AND claim_token IS NULL
                AND heartbeat_at < NOW() - ($3 || ' seconds')::interval`,
            [appId, tableId, String(Math.max(0, Math.floor(staleSeconds)))],
        );
    }

    /**
     * Start a job over the table. Answers its id, or null when one is running for the table.
     * `rulesHash`: what the job runs (lastDoneHash reads it back).
     */
    async function start(appId: string, tableId: string, kind: string, rows: number, rulesHash: string | null = null): Promise<string | null> {
        await ready();
        await interruptStale(appId, tableId);
        const res = await db.query(
            `INSERT INTO studio_app_table_jobs (app_id, table_id, kind, status, rows, rules_hash) VALUES ($1, $2, $3, 'running', $4, $5)
             ON CONFLICT (app_id, table_id) WHERE status = 'running' AND lane = 'write' DO NOTHING RETURNING id`,
            [appId, tableId, kind, whole(rows), rulesHash],
        );
        const id = res.rows[0]?.id;
        if (id === undefined || id === null) return null;
        await db.query(
            `DELETE FROM studio_app_table_jobs WHERE app_id = $1 AND table_id = $2 AND kind = $4 AND status NOT IN ('running', 'queued')
                AND id NOT IN (SELECT id FROM studio_app_table_jobs WHERE app_id = $1 AND table_id = $2 AND kind = $4 ORDER BY id DESC LIMIT $3)`,
            [appId, tableId, KEEP, kind],
        );
        return String(id);
    }

    /** The job is alive and this far. False when it is no longer the running job (it must stop). */
    async function beat(jobId: string, p: JobProgress): Promise<boolean> {
        const res = await db.query(
            `UPDATE studio_app_table_jobs SET done = $2, changed = $3, errors = $4, heartbeat_at = NOW() WHERE id = $1 AND status = 'running' RETURNING id`,
            [jobId, whole(p.done), whole(p.changed), whole(p.errors)],
        );
        return res.rows.length > 0;
    }

    /** The outcome of a running job. `error` is a sentence for the owner; it never holds a value of a row. */
    async function finish(jobId: string, status: 'done' | 'failed', p: JobProgress, error: string | null = null): Promise<void> {
        await db.query(
            `UPDATE studio_app_table_jobs SET status = $2, done = $3, changed = $4, errors = $5, error = $6, ended_at = NOW(), heartbeat_at = NOW()
              WHERE id = $1 AND status = 'running'`,
            [jobId, status, whole(p.done), whole(p.changed), whole(p.errors), error ? String(error).slice(0, ERROR_MAX) : null],
        );
    }

    /** The newest job of a kind over the table, or null. */
    async function latest(appId: string, tableId: string, kind: string): Promise<TableJob | null> {
        await ready();
        await interruptStale(appId, tableId);
        const { rows } = await db.query(
            'SELECT * FROM studio_app_table_jobs WHERE app_id = $1 AND table_id = $2 AND kind = $3 ORDER BY id DESC LIMIT 1',
            [appId, tableId, kind],
        );
        return rows[0] ? jobOf(rows[0]) : null;
    }

    /** The rules hash of the newest job of a kind over the table that finished ('done'), or null. */
    async function lastDoneHash(appId: string, tableId: string, kind: string): Promise<string | null> {
        await ready();
        const { rows } = await db.query(
            `SELECT rules_hash FROM studio_app_table_jobs WHERE app_id = $1 AND table_id = $2 AND kind = $3 AND status = 'done' ORDER BY id DESC LIMIT 1`,
            [appId, tableId, kind],
        );
        return typeof rows[0]?.rules_hash === 'string' ? rows[0].rules_hash : null;
    }

    /**
     * The newest jobs of the app, `perTable` per table (newest first within a table), for one
     * table or all; at most 200 rows. Running jobs that went silent are marked interrupted first.
     */
    async function recentJobs(appId: string, o: { tableId?: string | null; kind?: string | null; perTable?: number } = {}): Promise<Array<TableJob & { tableId: string; kind: string }>> {
        await ready();
        await interruptStale(appId, o.tableId ?? null);
        const per = Math.max(1, Math.min(KEEP, whole(o.perTable) || 3));
        const { rows } = await db.query(
            `SELECT * FROM (
                SELECT j.*, ROW_NUMBER() OVER (PARTITION BY table_id ORDER BY id DESC) AS rn FROM studio_app_table_jobs j
                 WHERE app_id = $1 AND ($2::text IS NULL OR table_id = $2) AND ($3::text IS NULL OR kind = $3)
             ) t WHERE rn <= $4 ORDER BY table_id, id DESC LIMIT 200`,
            [appId, o.tableId ?? null, o.kind ?? null, per],
        );
        return rows.map((r) => ({ ...jobOf(r), tableId: String(r.table_id), kind: String(r.kind) }));
    }

    /**
     * How far a job the worker claimed is, in the columns `latest` reads (`done` of `rows`): the
     * check before publication runs in the queue's go-live lane and says per test how far it is.
     */
    async function progress(jobId: string, claimToken: string, done: number, total: number): Promise<boolean> {
        const res = await db.query(
            `UPDATE studio_app_table_jobs SET done = $3, rows = $4 WHERE id = $1 AND claim_token = $2 AND status = 'running' RETURNING id`,
            [jobId, claimToken, whole(done), whole(total)],
        );
        return res.rows.length > 0;
    }

    return { start, beat, finish, latest, lastDoneHash, recentJobs, progress, ...makeStaleMarks(db, ready) };
}

export type StaleMark = { appId: string; tableId: string; reason: string; markedAt: string | null };

function markOf(r: Record<string, unknown>): StaleMark {
    return { appId: String(r.app_id), tableId: String(r.table_id), reason: String(r.reason), markedAt: iso(r.marked_at) };
}

/** The stale marks of the tables (see STALE MARKS in the header). */
function makeStaleMarks(db: Queryable, ready: () => Promise<unknown>) {
    /**
     * The table's derived values may be behind: a mark the stale pass picks up (one per table, the
     * first reason kept). A mark that is waiting keeps waiting: a new write does not cut it short.
     */
    async function markStale(appId: string, tableId: string, reason: string): Promise<void> {
        await ready();
        await db.query(
            // Never for a test copy of an app: its rows are put back after every test, and nothing
            // runs in it outside a test (goLive/twin.mts).
            `INSERT INTO studio_app_derive_stale (app_id, table_id, reason)
             SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM studio_apps a WHERE a.id = $1 AND a.twin_of IS NOT NULL)
             ON CONFLICT (app_id, table_id) DO UPDATE SET last_marked_at = NOW()`,
            [appId, tableId, String(reason).slice(0, 40)],
        );
    }

    /** The stale pass leaves the table's mark out of its list for `ms` from now. */
    async function deferStale(appId: string, tableId: string, ms: number): Promise<void> {
        await ready();
        await db.query(
            `UPDATE studio_app_derive_stale SET next_try_at = NOW() + ($3 || ' milliseconds')::interval WHERE app_id = $1 AND table_id = $2`,
            [appId, tableId, String(whole(ms))],
        );
    }

    /** The table's mark, or null. */
    async function staleOf(appId: string, tableId: string): Promise<StaleMark | null> {
        await ready();
        const { rows } = await db.query('SELECT * FROM studio_app_derive_stale WHERE app_id = $1 AND table_id = $2', [appId, tableId]);
        return rows[0] ? markOf(rows[0]) : null;
    }

    /** The marks of one app's tables (at most 200), oldest first. */
    async function staleMarksOf(appId: string): Promise<StaleMark[]> {
        await ready();
        const { rows } = await db.query(
            'SELECT * FROM studio_app_derive_stale WHERE app_id = $1 ORDER BY marked_at, table_id LIMIT 200', [appId],
        );
        return rows.map(markOf);
    }

    /** The oldest marks that are not waiting, at most `limit`. */
    async function listStale(limit: number): Promise<StaleMark[]> {
        await ready();
        const { rows } = await db.query(
            `SELECT * FROM studio_app_derive_stale WHERE next_try_at IS NULL OR next_try_at <= NOW()
              ORDER BY marked_at, app_id, table_id LIMIT $1`,
            [Math.max(1, whole(limit))],
        );
        return rows.map(markOf);
    }

    /**
     * Drop the table's mark. With `afterJob` (a job's id) only when no write marked the table after
     * that job started: the job covered every mark up to then. Null drops it whatever it holds.
     */
    async function clearStale(appId: string, tableId: string, afterJob: string | null): Promise<void> {
        await ready();
        if (afterJob === null) {
            await db.query('DELETE FROM studio_app_derive_stale WHERE app_id = $1 AND table_id = $2', [appId, tableId]);
            return;
        }
        await db.query(
            `DELETE FROM studio_app_derive_stale s USING studio_app_table_jobs j
              WHERE s.app_id = $1 AND s.table_id = $2 AND j.id = $3 AND s.last_marked_at < j.started_at`,
            [appId, tableId, afterJob],
        );
    }

    return { markStale, deferStale, staleOf, staleMarksOf, listStale, clearStale };
}

export type TableJobStore = ReturnType<typeof makeTableJobStore>;

let singleton: TableJobStore | null = null;

/** The store over the app's database, created on first use (awaits the data store's init). */
export function tableJobStore(): TableJobStore {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        singleton = makeTableJobStore(
            { query: (sql, params) => dbMod.run(sql, params) },
            { ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB() },
        );
    }
    return singleton;
}
