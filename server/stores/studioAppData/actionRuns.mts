/**
 * stores/studioAppData/actionRuns.mts: the action-run rows of an app (studio_app_action_runs,
 * DDL in ./schema.js). A background job is one row: inserted `running` (taking its lockKey),
 * progressed, heart-beaten, finished once. Not in the studioAppDataStore facade: the runner and
 * the jobs reach it through `actionRunStore()`.
 *
 *   insertRunningRun     start a row; a running row with the same app + lock_key refuses it
 *                        (a holder that stopped beating is reclaimed to `interrupted` first)
 *   countRunning         running rows of an app (optionally one viewer's), for the caps
 *   updateProgress       the progress JSON (and last_activity_at)
 *   heartbeat            last_activity_at of the rows this process runs
 *   finishRun            the end state; only a running row changes (never resurrects)
 *   getRun / listRunsForViewer / isLockHeld
 *   markStaleInterrupted rows nobody beats any more (a crashed replica) → interrupted
 *   markInterrupted      this process's rows at shutdown → interrupted
 *   pruneRuns            payloads nulled after the TTL, rows deleted after the retention; a
 *                        pause that outlived the retention, or whose starter is gone, is ended
 *
 * Paused runs are handled by ./pausedRuns.mts.
 *
 * Every read is keyed by the app id the caller has ALREADY authorised. Database access is injected.
 */

import { createRequire } from 'node:module';

import { makePausedRunQueries, retryApprovalWake, type EndedWait } from './pausedRuns.mts';

const nodeRequire = createRequire(import.meta.url);

type QueryResult = { rows: Record<string, unknown>[]; rowCount?: number | null; affectedRows?: number };
export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<QueryResult>;
}
export interface RunDb extends Queryable {
    tx<T>(fn: (client: Queryable) => Promise<T>): Promise<T>;
}

export type RunStatus = 'running' | 'paused' | 'success' | 'error' | 'interrupted' | 'cancelled' | 'refused';

export type ActionRunRow = {
    id: string; appId: string; ownerUserId: string; actionId: string; origin: string; draft: boolean;
    definitionVersion: number | null; dryRun: boolean; viewerUserId: string | null; status: RunStatus;
    error: string | null; errorCode: string | null; errorStep: Record<string, unknown> | null;
    lockKey: string | null; progress: Record<string, unknown>; result: unknown; vars: Record<string, unknown> | null;
    effects: unknown[] | null; instanceId: string | null; stepCount: number;
    startedAt: string | null; lastActivityAt: string | null; endedAt: string | null; durationMs: number | null;
    /** A run on hold: when it was paused, when the wake job continues it, what it waits for. Never the state itself. */
    pausedAt: string | null; wakeAt: string | null; waitKind: string | null; waitRef: string | null;
    resumeSeq: number; hasResumeToken: boolean; cancelRequested: boolean;
    /** The trigger of the app's definition that started the run (origin `trigger`), else null. */
    triggerId: string | null;
};

type Capacity = { perUser: number; perApp: number; staleMs: number };
type Limit = { kind: 'perUser' | 'perApp'; count: number };
export type InsertRun = {
    capacity?: Capacity;
    id: string; appId: string; ownerUserId: string; viewerUserId: string | null; actionId: string; origin: string;
    draft: boolean; definitionVersion: number | null; dryRun: boolean; lockKey: string | null; instanceId: string | null;
    staleMs: number; triggerId?: string | null; recoverable?: boolean;
};

export type FinishRun = {
    status: Exclude<RunStatus, 'running' | 'paused'>; result?: unknown; vars?: Record<string, unknown> | null; effects?: unknown[] | null;
    error?: string | null; errorCode?: string | null; errorStep?: Record<string, unknown> | null; durationMs?: number | null;
    stepCount?: number; truncated?: boolean; endedBy?: string | null; resumeSeq?: number;
};

const changed = (r: QueryResult): number => r.rowCount ?? r.affectedRows ?? 0;
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const json = (v: unknown): unknown => {
    if (typeof v !== 'string') return v ?? null;
    try { return JSON.parse(v); } catch { return null; }
};
const asObj = (v: unknown): Record<string, unknown> | null => {
    const j = json(v);
    return j && typeof j === 'object' && !Array.isArray(j) ? j as Record<string, unknown> : null;
};
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const toJson = (v: unknown): string | null => (v === undefined || v === null ? null : JSON.stringify(v));

function toRun(row: Record<string, unknown>): ActionRunRow {
    const effects = json(row.effects);
    return {
        id: String(row.id), appId: String(row.app_id), ownerUserId: String(row.owner_user_id), actionId: String(row.action_id),
        origin: String(row.origin), draft: row.draft === true, definitionVersion: num(row.definition_version), dryRun: row.dry_run === true,
        viewerUserId: text(row.viewer_user_id), status: String(row.status) as RunStatus,
        error: text(row.error), errorCode: text(row.error_code), errorStep: asObj(row.error_step),
        lockKey: text(row.lock_key), progress: asObj(row.progress) ?? {}, result: json(row.result) ?? null, vars: asObj(row.vars),
        effects: Array.isArray(effects) ? effects : null, instanceId: text(row.instance_id), stepCount: Number(row.step_count ?? 0),
        startedAt: iso(row.started_at), lastActivityAt: iso(row.last_activity_at), endedAt: iso(row.ended_at), durationMs: num(row.duration_ms),
        pausedAt: iso(row.paused_at), wakeAt: iso(row.wake_at), waitKind: text(row.wait_kind), waitRef: text(row.wait_ref),
        resumeSeq: Number(row.resume_seq ?? 0), hasResumeToken: typeof row.resume_token_hash === 'string' && row.resume_token_hash !== '',
        cancelRequested: row.cancel_requested === true, triggerId: text(row.trigger_id),
    };
}

/** A stale window in milliseconds as SQL: rows whose last_activity_at is older are dead. */
const STALE = (param: string): string => `last_activity_at < NOW() - make_interval(secs => ${param}::double precision / 1000)`;
const RECLAIMED = 'The run stopped answering (the server restarted or lost it) and was marked interrupted.';
const PAUSE_OUTLIVED = 'The run waited longer than runs are kept and was ended.';
const PAUSE_ORPHANED = 'The run was on hold for someone whose account no longer exists and was ended.';
/** A server run: a job row a process of ours walks (a background action, or a run a trigger started). */
export const SERVER_RUN_ORIGINS: readonly string[] = Object.freeze(['background', 'trigger']);
/** One isolated test walker per app, in addition to the test twin's own lease. */
export const TEST_JOB_LOCK = 'studio:isolated-test';
export const PREVIEW_JOB_LOCK = 'studio:model-preview';
const TEST_JOB = `dry_run = TRUE AND ((origin = 'test' AND lock_key = '${TEST_JOB_LOCK}')
    OR (origin = 'mcp' AND lock_key = '${PREVIEW_JOB_LOCK}'))`;
const SERVER_RUN = `(origin IN ('background', 'trigger') OR (${TEST_JOB}))`;
/** A row that holds its lockKey: running, or on hold. */
const HOLDS_LOCK = `status IN ('running', 'paused')`;

// A saved result is a safe continuation. An in-flight step has an unknown
// outcome, even when its worker died before it actually reached the provider.
// Both keep the operation lock. Only the former offers a resume button.
const SAVED = "paused_state->>'checkpoint' = 'saved'";
const CHECKPOINT = "origin = 'background' AND lock_key IS NOT NULL AND cancel_requested = FALSE AND paused_state->>'checkpoint' IN ('saved','pending')";
function interrupt(by: 'stale' | 'shutdown', reason: string): string {
    return `UPDATE studio_app_action_runs SET
        status = CASE WHEN ${CHECKPOINT} THEN 'paused' ELSE 'interrupted' END,
        ended_at = CASE WHEN ${CHECKPOINT} THEN NULL ELSE NOW() END,
        ended_by = CASE WHEN ${CHECKPOINT} THEN NULL ELSE '${by}' END,
        paused_at = CASE WHEN ${CHECKPOINT} THEN NOW() ELSE paused_at END,
        wait_kind = CASE WHEN ${CHECKPOINT} THEN CASE WHEN ${SAVED} THEN 'checkpoint' ELSE 'checkpoint_review' END ELSE wait_kind END,
        instance_id = NULL,
        error = CASE WHEN ${CHECKPOINT} AND NOT (${SAVED}) THEN 'The server stopped during a step. Check its result before starting another operation.' ELSE ${reason} END`;
}

/**
 * The new running row has obtained the unique lock. Look back under that
 * lock before launching a worker: a repeated start after a lost response
 * must also reuse a job which finished between the two requests.
 */
async function previousRun(client: Queryable, r: InsertRun): Promise<ActionRunRow | null> {
    if (!r.recoverable || !r.lockKey) return null;
    const { rows } = await client.query(
        `SELECT * FROM studio_app_action_runs WHERE app_id = $1 AND lock_key = $2 AND action_id = $3
          AND draft = $4 AND origin = 'background' AND status NOT IN ('running', 'paused') ORDER BY started_at DESC LIMIT 1`,
        [r.appId, r.lockKey, r.actionId, r.draft],
    );
    if (!rows[0]) return null;
    await client.query('DELETE FROM studio_app_action_runs WHERE id = $1', [r.id]);
    return toRun(rows[0]);
}

// Lock first so READ COMMITTED counts the preceding winner, including tests and resumptions.
async function reservePlace(client: Queryable, appId: string, viewer: string | null, limits: Capacity): Promise<Limit | null> {
    if (!limits.perApp && !limits.perUser) return null;
    await client.query('SELECT id FROM studio_apps WHERE id = $1 FOR UPDATE', [appId]);
    const { rows } = await client.query(
        `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE viewer_user_id = $2)::int AS mine
           FROM studio_app_action_runs
          WHERE app_id = $1 AND status = 'running' AND (origin = 'background' OR (${TEST_JOB})) AND NOT (${STALE('$3')})`,
        [appId, viewer, limits.staleMs],
    );
    const { total, mine } = rows[0];
    if (limits.perUser && Number(mine) >= limits.perUser) return { kind: 'perUser', count: Number(mine) };
    if (limits.perApp && Number(total) >= limits.perApp) return { kind: 'perApp', count: Number(total) };
    return null;
}

export function makeActionRunStore(db: RunDb, { ready = async () => {} }: { ready?: () => Promise<unknown> } = {}) {
    const paused = makePausedRunQueries(db, ready, toRun);
    const { endPauses: _endPauses, ...pausedQueries } = paused;
    /** Start a running row. A live holder of the same lockKey refuses it: `{ ok:false, holder }`. */
    async function insertRunningRun(r: InsertRun): Promise<{ ok: true } | { ok: false; holder: ActionRunRow | null; limit?: Limit }> {
        await ready();
        return db.tx(async (client) => {
            if (r.capacity) {
                const limit = await reservePlace(client, r.appId, r.viewerUserId, r.capacity);
                if (limit) return { ok: false as const, holder: null, limit };
            }
            if (r.lockKey) {
                await client.query(
                    `${interrupt('stale', '$4')}
                      WHERE app_id = $1 AND lock_key = $2 AND status = 'running' AND ${STALE('$3')}`,
                    [r.appId, r.lockKey, r.staleMs, RECLAIMED],
                );
            }
            const ins = await client.query(
                `INSERT INTO studio_app_action_runs
                    (id, app_id, owner_user_id, viewer_user_id, action_id, origin, draft, definition_version, dry_run, lock_key, instance_id, trigger_id, status)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'running')
                 ON CONFLICT DO NOTHING RETURNING id`,
                [r.id, r.appId, r.ownerUserId, r.viewerUserId, r.actionId, r.origin, r.draft, r.definitionVersion, r.dryRun, r.lockKey, r.instanceId, r.triggerId ?? null],
            );
            if (ins.rows.length) {
                const previous = await previousRun(client, r);
                return previous ? { ok: false as const, holder: previous } : { ok: true as const };
            }
            const { rows } = await client.query(
                `SELECT * FROM studio_app_action_runs WHERE app_id = $1 AND lock_key = $2 AND ${HOLDS_LOCK} LIMIT 1`,
                [r.appId, r.lockKey],
            );
            return { ok: false as const, holder: rows[0] ? toRun(rows[0]) : null };
        });
    }

    /** Running, still-beating rows of an app; with `viewerUserId` only theirs. */
    async function countRunning(appId: string, { viewerUserId, staleMs }: { viewerUserId?: string | null; staleMs: number }): Promise<number> {
        await ready();
        const { rows } = await db.query(
            `SELECT COUNT(*)::int AS n FROM studio_app_action_runs
              WHERE app_id = $1 AND status = 'running' AND (origin = 'background' OR (${TEST_JOB})) AND NOT (${STALE('$3')})
                AND ($2::text IS NULL OR viewer_user_id = $2)`,
            [appId, viewerUserId ?? null, staleMs],
        );
        return Number(rows[0]?.n ?? 0);
    }

    /** Compare-and-set before and after each effect. A stale worker cannot advance a reclaimed run. */
    async function checkpoint(id: string, resumeSeq: number, state: Record<string, unknown>): Promise<boolean> {
        await ready();
        return changed(await db.query(
            `UPDATE studio_app_action_runs SET paused_state = $3::jsonb, last_activity_at = NOW()
              WHERE id = $1 AND status = 'running' AND resume_seq = $2 AND cancel_requested = FALSE
                AND origin = 'background' AND lock_key IS NOT NULL`,
            [id, resumeSeq, JSON.stringify(state)],
        )) > 0;
    }

    async function cancelTestJob(appId: string, id: string, userId: string): Promise<boolean> {
        await ready();
        return changed(await db.query(
            `UPDATE studio_app_action_runs SET cancel_requested = TRUE
              WHERE app_id = $1 AND id = $2 AND viewer_user_id = $3 AND owner_user_id = $3 AND status = 'running' AND ${TEST_JOB}`,
            [appId, id, userId],
        )) > 0;
    }

    async function updateProgress(id: string, progress: Record<string, unknown>, resumeSeq?: number): Promise<void> {
        await ready();
        await db.query(
            `UPDATE studio_app_action_runs SET progress = $2::jsonb, last_activity_at = NOW()
              WHERE id = $1 AND status = 'running' AND ($3::int IS NULL OR resume_seq = $3)`,
            [id, JSON.stringify(progress), resumeSeq ?? null],
        );
    }

    async function heartbeat(ids: string[], resumeSeq?: number): Promise<number> {
        if (!ids.length) return 0;
        await ready();
        return changed(await db.query(
            `UPDATE studio_app_action_runs SET last_activity_at = NOW() WHERE id = ANY($1::text[]) AND status = 'running' AND ($2::int IS NULL OR resume_seq = $2)`,
            [ids, resumeSeq ?? null],
        ));
    }

    /** The end state. Only a running row changes: a swept or finished row is never resurrected. */
    async function finishRun(id: string, f: FinishRun): Promise<boolean> {
        await ready();
        return changed(await db.query(
            `UPDATE studio_app_action_runs
                SET status = CASE WHEN cancel_requested AND ${TEST_JOB} THEN 'cancelled' ELSE $2 END, result = $3::jsonb, vars = $4::jsonb, effects = $5::jsonb, error = $6, error_code = $7,
                    error_step = $8::jsonb, duration_ms = $9, step_count = $10, truncated = $11, ended_by = $12,
                    ended_at = NOW(), last_activity_at = NOW(), paused_state = NULL
              WHERE id = $1 AND status = 'running' AND ($13::int IS NULL OR resume_seq = $13)`,
            [id, f.status, toJson(f.result), toJson(f.vars), toJson(f.effects), f.error ?? null, f.errorCode ?? null,
                toJson(f.errorStep), f.durationMs ?? null, f.stepCount ?? 0, f.truncated === true, f.endedBy ?? null, f.resumeSeq ?? null],
        )) > 0;
    }

    async function getRun(appId: string, id: string): Promise<ActionRunRow | null> {
        await ready();
        const { rows } = await db.query('SELECT * FROM studio_app_action_runs WHERE app_id = $1 AND id = $2', [appId, id]);
        return rows[0] ? toRun(rows[0]) : null;
    }

    /** One viewer's runs of an app, newest first (at most 50). */
    async function listRunsForViewer(appId: string, viewerUserId: string, opts: { activeOnly?: boolean; actionId?: string | null; limit?: number } = {}): Promise<ActionRunRow[]> {
        await ready();
        const limit = Math.max(1, Math.min(50, Math.floor(opts.limit ?? 20)));
        const { rows } = await db.query(
            `SELECT * FROM studio_app_action_runs
              WHERE app_id = $1 AND viewer_user_id = $2 AND origin = 'background'
                AND ($3::boolean IS NOT TRUE OR ${HOLDS_LOCK})
                AND ($4::text IS NULL OR action_id = $4)
              ORDER BY started_at DESC, id DESC LIMIT ${limit}`,
            [appId, viewerUserId, opts.activeOnly === true, opts.actionId ?? null],
        );
        return rows.map(toRun);
    }

    /** The live holder of `lockKey` in the app, or null (a holder that stopped beating does not count). */
    async function isLockHeld(appId: string, lockKey: string, staleMs: number): Promise<ActionRunRow | null> {
        await ready();
        const { rows } = await db.query(
            `SELECT * FROM studio_app_action_runs
              WHERE app_id = $1 AND lock_key = $2 AND (status = 'paused' OR (status = 'running' AND (paused_state IS NOT NULL OR NOT (${STALE('$3')})))) LIMIT 1`,
            [appId, lockKey, staleMs],
        );
        return rows[0] ? toRun(rows[0]) : null;
    }

    /** Server-run rows nobody beats any more (their replica died) → interrupted. */
    async function markStaleInterrupted(staleMs: number, limit = 200): Promise<number> {
        await ready();
        return changed(await db.query(
            `${interrupt('stale', '$3')}
              WHERE id IN (SELECT id FROM studio_app_action_runs
                            WHERE status = 'running' AND ${SERVER_RUN} AND ${STALE('$1')}
                            ORDER BY last_activity_at LIMIT $2)
                AND status = 'running' AND ${STALE('$1')}`,
            [staleMs, Math.max(1, Math.floor(limit)), RECLAIMED],
        ));
    }

    async function markInterrupted(ids: string[], reason: string, resumeSeq?: number): Promise<number> {
        if (!ids.length) return 0;
        await ready();
        return changed(await db.query(
            `${interrupt('shutdown', '$2')}
              WHERE id = ANY($1::text[]) AND status = 'running' AND ($3::int IS NULL OR resume_seq = $3)`,
            [ids, reason, resumeSeq ?? null],
        ));
    }

    /**
     * Payloads nulled after `resultTtlHours`, rows deleted after `retentionDays` (0 = keep), `batch` rows per statement.
     * `onEndedWait` hears every pause this ended that waited for something (an approval request to withdraw);
     * a failure there is the caller's to log and never stops the pass.
     */
    async function pruneRuns({ resultTtlHours, retentionDays, batch = 1000, onEndedWait }: {
        resultTtlHours: number; retentionDays: number; batch?: number; onEndedWait?: (wait: EndedWait) => Promise<unknown>;
    }): Promise<{ nulled: number; deleted: number; expired: number }> {
        await ready();
        const size = Math.max(1, Math.floor(batch));
        let nulled = 0;
        let deleted = 0;
        // A run on hold for a starter whose account was erased (viewer_user_id detached) can never
        // be resumed: it ends here and its state goes. So does a pause older than the retention.
        const ended = [
            ...await paused.endPauses(`viewer_user_id IS NULL`, [], PAUSE_ORPHANED, size),
            ...await paused.endPauses(`wait_kind IN ('checkpoint','checkpoint_review')
                AND (paused_state->>'recoveryMaxMs')::double precision > 0
                AND paused_at < NOW() - make_interval(secs => (paused_state->>'recoveryMaxMs')::double precision / 1000)`,
            [], PAUSE_OUTLIVED, size),
            ...(retentionDays > 0 ? await paused.endPauses(`started_at < NOW() - make_interval(days => $3::int)`, [retentionDays], PAUSE_OUTLIVED, size) : []),
        ];
        const expired = ended.length;
        if (onEndedWait) {
            for (const wait of ended) if (wait.waitKind) await onEndedWait(wait).catch(() => undefined);
        }
        if (resultTtlHours > 0) {
            nulled = changed(await db.query(
                `UPDATE studio_app_action_runs SET result = NULL, vars = NULL, effects = NULL, progress = '{}'::jsonb, paused_state = NULL
                  WHERE id IN (SELECT id FROM studio_app_action_runs
                                WHERE status NOT IN ('running', 'paused') AND ended_at < NOW() - make_interval(hours => $1::int)
                                  AND (result IS NOT NULL OR vars IS NOT NULL OR effects IS NOT NULL OR progress <> '{}'::jsonb OR paused_state IS NOT NULL)
                                LIMIT $2)`,
                [resultTtlHours, size],
            ));
        }
        if (retentionDays > 0) {
            deleted = changed(await db.query(
                `DELETE FROM studio_app_action_runs
                  WHERE id IN (SELECT id FROM studio_app_action_runs
                                WHERE status NOT IN ('running', 'paused') AND started_at < NOW() - make_interval(days => $1::int) LIMIT $2)`,
                [retentionDays, size],
            ));
        }
        return { nulled, deleted, expired };
    }

    async function resumeWithinCapacity(row: ActionRunRow, instanceId: string, limits: Capacity, approvalDecision = false) {
        if (row.origin !== 'background') return paused.claimResume(row.id, row.resumeSeq, instanceId);
        await ready();
        return db.tx(async client => {
            if (await reservePlace(client, row.appId, row.viewerUserId, limits)) {
                if (approvalDecision) await retryApprovalWake(client, row);
                return 'busy' as const;
            }
            return makePausedRunQueries(client, async () => {}, toRun).claimResume(row.id, row.resumeSeq, instanceId);
        });
    }

    return {
        resumeWithinCapacity, insertRunningRun, countRunning, checkpoint, cancelTestJob, updateProgress, heartbeat, finishRun, getRun, listRunsForViewer, isLockHeld,
        markStaleInterrupted, markInterrupted, pruneRuns, ...pausedQueries,
    };
}

export type ActionRunStore = ReturnType<typeof makeActionRunStore>;

let singleton: ActionRunStore | null = null;

/** The store over the app's database, created on first use (awaits the data store's init). */
export function actionRunStore(): ActionRunStore {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<QueryResult>; withTransaction: <T>(fn: (c: Queryable) => Promise<T>) => Promise<T> };
        singleton = makeActionRunStore(
            { query: (sql, params) => dbMod.run(sql, params), tx: (fn) => dbMod.withTransaction(fn) },
            { ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB() },
        );
    }
    return singleton;
}
