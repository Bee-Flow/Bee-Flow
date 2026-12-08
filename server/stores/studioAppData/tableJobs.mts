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
 * Only the newest KEEP jobs of a table are kept. The rows go with their app (the foreign key).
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

export type JobStatus = 'running' | 'done' | 'failed' | 'interrupted';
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
const STATUSES: readonly string[] = ['running', 'done', 'failed', 'interrupted'];

function jobOf(r: Record<string, unknown>): TableJob {
    const status = STATUSES.includes(String(r.status)) ? (String(r.status) as JobStatus) : 'failed';
    return {
        jobId: String(r.id), status, rows: whole(r.rows), done: whole(r.done), changed: whole(r.changed), errors: whole(r.errors),
        startedAt: iso(r.started_at), endedAt: iso(r.ended_at),
        ...(typeof r.error === 'string' && r.error ? { error: r.error } : {}),
    };
}

export function makeTableJobStore(db: Queryable, { ready = async () => {}, staleSeconds = STALE_SECONDS }: { ready?: () => Promise<unknown>; staleSeconds?: number } = {}) {
    /** Running jobs of the table that have been silent too long are no longer running. */
    async function interruptStale(appId: string, tableId: string): Promise<void> {
        await db.query(
            `UPDATE studio_app_table_jobs SET status = 'interrupted', ended_at = NOW()
              WHERE app_id = $1 AND table_id = $2 AND status = 'running' AND heartbeat_at < NOW() - ($3 || ' seconds')::interval`,
            [appId, tableId, String(Math.max(0, Math.floor(staleSeconds)))],
        );
    }

    /** Start a job over the table. Answers its id, or null when one is running for the table. */
    async function start(appId: string, tableId: string, kind: string, rows: number): Promise<string | null> {
        await ready();
        await interruptStale(appId, tableId);
        const res = await db.query(
            `INSERT INTO studio_app_table_jobs (app_id, table_id, kind, status, rows) VALUES ($1, $2, $3, 'running', $4)
             ON CONFLICT (app_id, table_id) WHERE status = 'running' DO NOTHING RETURNING id`,
            [appId, tableId, kind, whole(rows)],
        );
        const id = res.rows[0]?.id;
        if (id === undefined || id === null) return null;
        await db.query(
            `DELETE FROM studio_app_table_jobs WHERE app_id = $1 AND table_id = $2 AND status <> 'running'
                AND id NOT IN (SELECT id FROM studio_app_table_jobs WHERE app_id = $1 AND table_id = $2 ORDER BY id DESC LIMIT $3)`,
            [appId, tableId, KEEP],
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

    return { start, beat, finish, latest };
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
