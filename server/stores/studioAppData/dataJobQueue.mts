/**
 * stores/studioAppData/dataJobQueue.mts: the queue of the data jobs (load runs, later refreshes,
 * previews and the go-live checks) and their run log, on studio_app_table_jobs (DDL in
 * ./tableJobsSchema.mts). The worker (jobs/studioAppDataJobs.mts) claims from here; what may be
 * claimed is the feature's decision (appStudio/warehouse/dataJobs.mts).
 *
 * A JOB'S LIFE. `enqueue` writes it 'queued' (one queued or running job per app, table, kind and
 * lane: a second ask answers the first one's id). `claim` makes it 'running' with a fresh
 * `claim_token`; every later write of the job names that token, so a job that was taken over
 * cannot write over its successor. A running job beats at least every HEARTBEAT_SECONDS
 * (`beat`); one silent for STALE_SECONDS goes back to 'queued' (`takeOverStale`) and the next
 * claim goes on from its checkpoint. `requeue` puts it back itself (a stop of the server, a
 * retry after a back-off), `finish` ends it ('done', 'failed', 'cancelled'). A run that took
 * longer than the maximum, or was claimed too often, fails (`failOverdue`).
 *
 * THE RUN LOG. Every row is a run: what it read, inserted, updated, deleted and rejected, how
 * long it took, and how it ended (a fixed error code next to a sentence; never a value of a row).
 * Finished runs older than STUDIO_WH_RUN_RETENTION_DAYS are deleted (`prune`).
 */

import { createRequire } from 'node:module';
import { recordJobAge } from '../../telemetry/capacity.mts';

import type { Queryable } from './actionRuns.mts';

const nodeRequire = createRequire(import.meta.url);

export type Lane = 'write' | 'preview' | 'golive';
export const LANES: readonly Lane[] = Object.freeze(['write', 'preview', 'golive']);
const ERROR_MAX = 300;

export type EnqueueInput = {
    appId: string; orgId: string | null; tableId: string; kind: string; lane: Lane;
    sourceId?: string | null; trigger?: string; runGroup?: string | null; notBefore?: Date | null;
    payload?: Record<string, unknown> | null;
};

export type ClaimedJob = {
    jobId: string; appId: string; orgId: string | null; tableId: string; kind: string; lane: Lane;
    sourceId: string | null; trigger: string | null; attempt: number; claimToken: string;
    payload: Record<string, unknown> | null;
    /** What the run counted before it was claimed again (a run that goes on from its checkpoint). */
    counts: RunCounts;
};

export type RunCounts = { rowsIn: number; inserted: number; updated: number; deleted: number; rejected: number };

export type DataRun = RunCounts & {
    jobId: string; kind: string; lane: Lane; tableId: string; sourceId: string | null; status: string;
    trigger: string | null; attempt: number; truncated: boolean; errorCode: string | null; error: string | null;
    queuedAt: string | null; startedAt: string | null; endedAt: string | null; durationMs: number | null;
    lagSeconds: number | null;
    /** A refresh: which way it ran and why (appStudio/warehouse/refreshParts.mts RefreshMode); null for other runs. */
    refreshMode: Record<string, unknown> | null;
};

export type Outcome = Partial<RunCounts> & {
    status: 'done' | 'failed' | 'cancelled'; truncated?: boolean; errorCode?: string | null; error?: string | null;
    lagSeconds?: number | null;
    /** A refresh: which way it ran and why (codes, counts and an English sentence; never a value of a row). */
    refreshMode?: Record<string, unknown> | null;
};

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' && v ? v : null));
const whole = (v: unknown): number => Math.max(0, Math.floor(Number(v)) || 0);
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const laneOf = (v: unknown): Lane => (LANES.includes(v as Lane) ? (v as Lane) : 'write');

function claimedOf(r: Record<string, unknown>): ClaimedJob {
    return {
        jobId: String(r.id), appId: String(r.app_id), orgId: text(r.org_id), tableId: String(r.table_id), kind: String(r.kind),
        lane: laneOf(r.lane), sourceId: text(r.source_id), trigger: text(r.trigger), attempt: whole(r.attempt),
        claimToken: String(r.claim_token || ''), payload: r.payload && typeof r.payload === 'object' ? r.payload as Record<string, unknown> : null,
        counts: { rowsIn: whole(r.rows_in), inserted: whole(r.inserted), updated: whole(r.updated), deleted: whole(r.deleted), rejected: whole(r.rejected) },
    };
}

function runOf(r: Record<string, unknown>): DataRun {
    const startedAt = iso(r.started_at);
    const endedAt = iso(r.ended_at);
    const queued = r.status === 'queued';
    return {
        jobId: String(r.id), kind: String(r.kind), lane: laneOf(r.lane), tableId: String(r.table_id), sourceId: text(r.source_id),
        status: String(r.status), trigger: text(r.trigger), attempt: whole(r.attempt),
        rowsIn: whole(r.rows_in), inserted: whole(r.inserted), updated: whole(r.updated), deleted: whole(r.deleted), rejected: whole(r.rejected),
        truncated: r.truncated === true, errorCode: text(r.error_code), error: text(r.error),
        queuedAt: iso(r.queued_at), startedAt: queued ? null : startedAt, endedAt,
        durationMs: !queued && startedAt && endedAt ? Math.max(0, Date.parse(endedAt) - Date.parse(startedAt)) : null,
        lagSeconds: r.lag_seconds === null || r.lag_seconds === undefined ? null : whole(r.lag_seconds),
        refreshMode: r.refresh_mode && typeof r.refresh_mode === 'object' ? r.refresh_mode as Record<string, unknown> : null,
    };
}

/** A unique violation: another process claimed a job for the same table (or golive app) first. */
const isUniqueViolation = (e: unknown): boolean => (e as { code?: string })?.code === '23505';

type Ready = () => Promise<unknown>;

/** Queueing, and claiming what is due. */
function claimPart(db: Queryable, ready: Ready) {
    /** Queue a job. A queued or running one for the same app, table, kind and lane answers instead. */
    async function enqueue(input: EnqueueInput): Promise<{ jobId: string; existing: boolean }> {
        await ready();
        const found = await db.query(
            `SELECT id FROM studio_app_table_jobs WHERE app_id = $1 AND table_id = $2 AND kind = $3 AND lane = $4
                AND status IN ('queued', 'running') ORDER BY id LIMIT 1`,
            [input.appId, input.tableId, input.kind, input.lane],
        );
        if (found.rows[0]) return { jobId: String(found.rows[0].id), existing: true };
        const res = await db.query(
            `INSERT INTO studio_app_table_jobs (app_id, org_id, table_id, kind, lane, status, source_id, trigger, run_group, not_before, queued_at, payload)
             VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7, $8, COALESCE($9::timestamptz, NOW()), NOW(), $10::jsonb) RETURNING id`,
            [input.appId, input.orgId, input.tableId, input.kind, input.lane, input.sourceId ?? null, input.trigger || 'manual',
                input.runGroup ?? null, input.notBefore ? input.notBefore.toISOString() : null, input.payload ? JSON.stringify(input.payload) : null],
        );
        return { jobId: String(res.rows[0].id), existing: false };
    }

    /**
     * Queued jobs that are due, oldest first, in the given lanes; a job whose table (golive: whose
     * app) already has a running job in its lane is left out (it could not be claimed).
     */
    async function due(lanes: readonly Lane[], limit: number): Promise<ClaimedJob[]> {
        await ready();
        const { rows } = await db.query(
            `SELECT j.* FROM studio_app_table_jobs j
              WHERE j.status = 'queued' AND j.lane = ANY($1::text[]) AND (j.not_before IS NULL OR j.not_before <= NOW())
                AND NOT EXISTS (SELECT 1 FROM studio_app_table_jobs r WHERE r.status = 'running' AND r.lane = j.lane AND r.app_id = j.app_id
                                 AND (j.lane = 'golive' OR r.table_id = j.table_id))
              ORDER BY j.not_before NULLS FIRST, j.id LIMIT $2`,
            [lanes, Math.max(1, whole(limit))],
        );
        return rows.map(claimedOf);
    }

    /** Running jobs per app and per organisation in the write and preview lanes (the caps count these). */
    async function runningCounts(): Promise<{ byApp: Map<string, Record<Lane, number>>; byOrg: Map<string, number> }> {
        await ready();
        const { rows } = await db.query(
            `SELECT app_id, org_id, lane, COUNT(*)::int AS n FROM studio_app_table_jobs
              WHERE status = 'running' AND lane IN ('write', 'preview') GROUP BY app_id, org_id, lane`,
            [],
        );
        const byApp = new Map<string, Record<Lane, number>>();
        const byOrg = new Map<string, number>();
        for (const r of rows) {
            const app = byApp.get(String(r.app_id)) || { write: 0, preview: 0, golive: 0 };
            app[laneOf(r.lane)] += whole(r.n);
            byApp.set(String(r.app_id), app);
            if (r.org_id) byOrg.set(String(r.org_id), (byOrg.get(String(r.org_id)) || 0) + whole(r.n));
        }
        return { byApp, byOrg };
    }

    /** Claim a queued job with `token`; null when another process was first or the table got busy. */
    async function claim(jobId: string, token: string): Promise<ClaimedJob | null> {
        await ready();
        try {
            const res = await db.query(
                `UPDATE studio_app_table_jobs SET status = 'running', claim_token = $2, attempt = attempt + 1,
                        started_at = CASE WHEN attempt = 0 THEN NOW() ELSE started_at END, heartbeat_at = NOW()
                  WHERE id = $1 AND status = 'queued' RETURNING *,
                        EXTRACT(EPOCH FROM (NOW() - queued_at))::float8 * 1000 AS age_ms`,
                [jobId, token],
            );
            const age = res.rows[0]?.age_ms;
            if (typeof age === 'number') recordJobAge('studio_data', age);
            return res.rows[0] ? claimedOf(res.rows[0]) : null;
        } catch (e) {
            if (isUniqueViolation(e)) return null;
            throw e;
        }
    }

    return { enqueue, due, runningCounts, claim };
}

/** What a claimed job reports while it runs and when it ends (only with its claim token). */
function runPart(db: Queryable) {
    /** The job is alive and this far. False when the claim is no longer this one's (it must stop). */
    async function beat(jobId: string, token: string, counts: Partial<RunCounts> = {}): Promise<boolean> {
        const res = await db.query(
            `UPDATE studio_app_table_jobs SET heartbeat_at = NOW(), rows_in = $3, inserted = $4, updated = $5, deleted = $6, rejected = $7
              WHERE id = $1 AND claim_token = $2 AND status = 'running' RETURNING id`,
            [jobId, token, whole(counts.rowsIn), whole(counts.inserted), whole(counts.updated), whole(counts.deleted), whole(counts.rejected)],
        );
        return res.rows.length > 0;
    }

    /** The outcome of a claimed job. False when its claim was no longer this one's. */
    async function finish(jobId: string, token: string, o: Outcome): Promise<boolean> {
        const res = await db.query(
            `UPDATE studio_app_table_jobs SET status = $3, ended_at = NOW(), heartbeat_at = NOW(), claim_token = NULL,
                    rows_in = $4, inserted = $5, updated = $6, deleted = $7, rejected = $8, truncated = $9,
                    error_code = $10, error = $11, lag_seconds = $12, refresh_mode = $13::jsonb
              WHERE id = $1 AND claim_token = $2 AND status = 'running' RETURNING id`,
            [jobId, token, o.status, whole(o.rowsIn), whole(o.inserted), whole(o.updated), whole(o.deleted), whole(o.rejected),
                o.truncated === true, o.errorCode ?? null, o.error ? String(o.error).slice(0, ERROR_MAX) : null,
                o.lagSeconds === null || o.lagSeconds === undefined ? null : whole(o.lagSeconds),
                o.refreshMode ? JSON.stringify(o.refreshMode) : null],
        );
        return res.rows.length > 0;
    }

    /** Back in the queue (a stop of the server, a retry after `delayMs`); its counts so far stay. */
    async function requeue(jobId: string, token: string, { delayMs = 0, errorCode = null, error = null }: { delayMs?: number; errorCode?: string | null; error?: string | null } = {}): Promise<boolean> {
        const res = await db.query(
            `UPDATE studio_app_table_jobs SET status = 'queued', claim_token = NULL, not_before = NOW() + ($3 || ' milliseconds')::interval,
                    error_code = $4, error = $5
              WHERE id = $1 AND claim_token = $2 AND status = 'running' RETURNING id`,
            [jobId, token, String(whole(delayMs)), errorCode, error ? String(error).slice(0, ERROR_MAX) : null],
        );
        return res.rows.length > 0;
    }

    return { beat, finish, requeue };
}

/** The sweep's upkeep: stale claims, overdue jobs, waits, cancellations and old runs. */
function upkeepPart(db: Queryable, ready: Ready) {
    /** Claimed jobs silent for `staleSeconds` go back to the queue; answers how many. */
    async function takeOverStale(staleSeconds: number): Promise<number> {
        await ready();
        const res = await db.query(
            `UPDATE studio_app_table_jobs SET status = 'queued', claim_token = NULL, not_before = NOW()
              WHERE status = 'running' AND claim_token IS NOT NULL AND heartbeat_at < NOW() - ($1 || ' seconds')::interval RETURNING id`,
            [String(whole(staleSeconds))],
        );
        return res.rows.length;
    }

    /**
     * Jobs past their limits fail: running longer than `maxRunMs` since their first claim, or
     * queued again after `maxAttempts` claims (0: no limit). Answers how many.
     */
    async function failOverdue(maxRunMs: number, maxAttempts: number): Promise<number> {
        await ready();
        const res = await db.query(
            `UPDATE studio_app_table_jobs SET status = 'failed', ended_at = NOW(), claim_token = NULL,
                    error_code = CASE WHEN $2::int > 0 AND attempt >= $2::int AND status = 'queued' THEN 'too_many_attempts' ELSE 'max_run_time' END,
                    error = CASE WHEN $2::int > 0 AND attempt >= $2::int AND status = 'queued'
                                 THEN 'The run was started too often without finishing (STUDIO_WH_MAX_ATTEMPTS).'
                                 ELSE 'The run took longer than allowed (STUDIO_WH_MAX_RUN_MS).' END
              WHERE queued_at IS NOT NULL AND (
                    ($1::bigint > 0 AND status IN ('running', 'queued') AND attempt > 0 AND started_at < NOW() - ($1::bigint || ' milliseconds')::interval)
                 OR ($2::int > 0 AND status = 'queued' AND attempt >= $2::int))
              RETURNING id`,
            [String(whole(maxRunMs)), whole(maxAttempts)],
        );
        return res.rows.length;
    }

    /** A queued job that may not be claimed now waits `ms`, with the reason as its error code (what the run log shows). */
    async function defer(jobId: string, ms: number, reason: string): Promise<void> {
        await db.query(
            `UPDATE studio_app_table_jobs SET not_before = NOW() + ($2 || ' milliseconds')::interval, error_code = $3
              WHERE id = $1 AND status = 'queued'`,
            [jobId, String(whole(ms)), reason],
        );
    }

    /** Queued jobs of a source (or of the whole app with null) are cancelled; answers how many. */
    async function cancelQueued(appId: string, sourceId: string | null): Promise<number> {
        await ready();
        const res = await db.query(
            `UPDATE studio_app_table_jobs SET status = 'cancelled', ended_at = NOW()
              WHERE app_id = $1 AND status = 'queued' AND ($2::text IS NULL OR source_id = $2) RETURNING id`,
            [appId, sourceId],
        );
        return res.rows.length;
    }

    /** Finished runs older than `days` are deleted (0: kept); answers how many. */
    async function prune(days: number): Promise<number> {
        await ready();
        if (whole(days) === 0) return 0;
        const res = await db.query(
            `DELETE FROM studio_app_table_jobs WHERE queued_at IS NOT NULL AND status NOT IN ('queued', 'running')
                AND COALESCE(ended_at, queued_at) < NOW() - ($1 || ' days')::interval RETURNING id`,
            [String(whole(days))],
        );
        return res.rows.length;
    }

    return { defer, takeOverStale, failOverdue, cancelQueued, prune };
}

/** The run log: the runs of an app, and one run. */
function logPart(db: Queryable, ready: Ready) {
    /** The runs of an app from the queue, newest first: of one source, or all (at most 200). */
    async function listRuns(appId: string, o: { sourceId?: string | null; kind?: string | null; limit?: number } = {}): Promise<DataRun[]> {
        await ready();
        const { rows } = await db.query(
            `SELECT * FROM studio_app_table_jobs WHERE app_id = $1 AND queued_at IS NOT NULL
                AND ($2::text IS NULL OR source_id = $2) AND ($3::text IS NULL OR kind = $3)
              ORDER BY id DESC LIMIT $4`,
            [appId, o.sourceId ?? null, o.kind ?? null, Math.max(1, Math.min(200, whole(o.limit) || 20))],
        );
        return rows.map(runOf);
    }

    /**
     * One page of an app's loads and refreshes for the Activity list, newest first (by id): those of
     * one table or source (`tableId` matches either), of one kind (`held`: refreshes a check held),
     * only those that went wrong or were held or warned (`problems`), and older than run `beforeId`.
     * Answers at most `limit` + 1 runs, so the caller knows whether there is a next page.
     */
    async function activityRuns(appId: string, o: { tableIds?: readonly string[] | null; kind?: 'load' | 'refresh' | 'held' | null; problems?: boolean; beforeId?: string | null; limit: number }): Promise<DataRun[]> {
        await ready();
        const digits = (v: string): boolean => v.length >= 1 && v.length <= 18 && [...v].every((ch) => ch >= '0' && ch <= '9');
        const before = o.beforeId && digits(o.beforeId) ? o.beforeId : null;
        const kind = o.kind === 'held' ? 'refresh' : o.kind ?? null;
        const { rows } = await db.query(
            `SELECT * FROM studio_app_table_jobs WHERE app_id = $1 AND queued_at IS NOT NULL AND kind IN ('load', 'refresh')
                AND ($2::text IS NULL OR table_id IN (SELECT jsonb_array_elements_text($2::jsonb)) OR source_id IN (SELECT jsonb_array_elements_text($2::jsonb)))
                AND ($3::text IS NULL OR kind = $3)
                AND ($4::boolean IS NOT TRUE OR error_code = 'check_held')
                AND ($5::boolean IS NOT TRUE OR status = 'failed' OR error_code = 'check_warned')
                AND ($6::bigint IS NULL OR id < $6::bigint)
              ORDER BY id DESC LIMIT $7`,
            [appId, o.tableIds?.length ? JSON.stringify(o.tableIds) : null, kind, o.kind === 'held', o.problems === true, before, Math.max(1, Math.min(201, whole(o.limit) + 1))],
        );
        return rows.map(runOf);
    }

    /** A run by id within its app, or null. */
    async function getRun(appId: string, jobId: string): Promise<DataRun | null> {
        await ready();
        if (!/^\d{1,18}$/.test(jobId)) return null;
        const { rows } = await db.query('SELECT * FROM studio_app_table_jobs WHERE app_id = $1 AND id = $2 AND queued_at IS NOT NULL', [appId, jobId]);
        return rows[0] ? runOf(rows[0]) : null;
    }

    /** The ids of an app's jobs still queued or running (a load keeps their seen keys). */
    async function liveJobIds(appId: string): Promise<Set<string>> {
        await ready();
        const { rows } = await db.query(`SELECT id FROM studio_app_table_jobs WHERE app_id = $1 AND status IN ('queued', 'running')`, [appId]);
        return new Set(rows.map((r) => String(r.id)));
    }

    /**
     * The lowest id of a write job on one of `tableIds` queued before job `beforeId` and not finished
     * (a refresh in parts reads the raw rows only up to it); null: there is none.
     */
    async function openBelow(appId: string, tableIds: readonly string[], beforeId: string): Promise<number | null> {
        await ready();
        if (!tableIds.length || !/^\d{1,18}$/.test(beforeId)) return null;
        const { rows } = await db.query(
            `SELECT min(id) AS id FROM studio_app_table_jobs WHERE app_id = $1 AND table_id = ANY($2::text[]) AND lane = 'write'
                AND status IN ('queued', 'running') AND id < $3`,
            [appId, [...tableIds], beforeId],
        );
        const id = rows[0]?.id;
        return id === null || id === undefined ? null : Number(id);
    }

    return { listRuns, activityRuns, getRun, liveJobIds, openBelow };
}

export function makeDataJobQueue(db: Queryable, { ready = async () => {} }: { ready?: Ready } = {}) {
    return { ...claimPart(db, ready), ...runPart(db), ...upkeepPart(db, ready), ...logPart(db, ready) };
}

export type DataJobQueue = ReturnType<typeof makeDataJobQueue>;

let singleton: DataJobQueue | null = null;

/** The queue over the app's database, created on first use (awaits the data store's init). */
export function dataJobQueue(): DataJobQueue {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        singleton = makeDataJobQueue(
            { query: (sql, params) => dbMod.run(sql, params) },
            { ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB() },
        );
    }
    return singleton;
}
