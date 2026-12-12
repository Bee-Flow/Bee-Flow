/**
 * stores/studioApp/goLiveWatch.mts: the watch after a version of an app goes live (the rows of
 * studio_app_golive_watch, DDL in ./goLiveSchema.mts) and the run numbers it compares (read from
 * studio_app_action_runs, never written here).
 *
 *   startWatch      a go-live: the open watch of the app is superseded, a new one starts
 *   openWatches     the watches still open, longest unchecked first, with the app's owner, name and live version
 *   closeWatch      green, superseded, or alerted with its findings (codes and counts only)
 *   latestWatch     the newest watch of an app (a green one tells a later change it may go on)
 *   actionStats     per action and origin: runs, errors and p95 duration of one version in a window
 *   errorCodes      per action and origin: the error codes of one version (in a window, or all kept)
 *   triggerRuns     per trigger: the runs of one version in a window
 *
 * Only finished runs of the published copy count: no draft run, no dry run. Every query is keyed by
 * the app id. Plain TypeScript; the database arrives as `db`, the init as `ready`.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export type WatchStatus = 'watching' | 'alerted' | 'green' | 'superseded';

export type WatchRow = {
    id: string; appId: string; version: number | null; previousVersion: number | null; previousLiveAt: string | null;
    startedAt: string; endsAt: string; status: WatchStatus; findings: unknown[];
};

export type OpenWatch = WatchRow & {
    ownerId: string; appName: string; organizationId: string | null;
    isPublished: boolean; liveVersion: number | null; publishedDefinition: Record<string, unknown> | null;
};

export type ActionStats = { actionId: string; origin: string; runs: number; errors: number; p95Ms: number | null };
export type ActionCodes = { actionId: string; origin: string; codes: string[] };
export type TriggerRuns = { triggerId: string; runs: number };

export type Window = { from: string | null; to: string | null };

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const intOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const objOf = (v: unknown): Record<string, unknown> | null => {
    const parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
};

function toWatch(r: Record<string, unknown>): WatchRow {
    const findings = typeof r.findings === 'string' ? JSON.parse(r.findings) : r.findings;
    return {
        id: String(r.id), appId: String(r.app_id), version: intOrNull(r.version), previousVersion: intOrNull(r.previous_version),
        previousLiveAt: iso(r.previous_live_at), startedAt: iso(r.started_at) ?? '', endsAt: iso(r.ends_at) ?? '',
        status: String(r.status) as WatchStatus, findings: Array.isArray(findings) ? findings : [],
    };
}

/** The runs of the published copy of one version, finished, in the window (open ends: no bound). */
const RUNS_OF_VERSION = `app_id = $1 AND definition_version = $2 AND draft = FALSE AND dry_run = FALSE
    AND status NOT IN ('running', 'paused') AND ($3::timestamptz IS NULL OR started_at >= $3) AND ($4::timestamptz IS NULL OR started_at < $4)`;

type Io = { db: Queryable; ready: () => Promise<unknown>; newId: () => string };

async function startWatch(io: Io, appId: string, w: { version: number | null; previousVersion: number | null; previousLiveAt: string | null; hours: number }): Promise<WatchRow> {
    await io.ready();
    await io.db.query(
        `UPDATE studio_app_golive_watch SET status = 'superseded', closed_at = NOW() WHERE app_id = $1 AND status = 'watching'`, [appId],
    );
    const { rows } = await io.db.query(
        `INSERT INTO studio_app_golive_watch (id, app_id, version, previous_version, previous_live_at, ends_at)
         VALUES ($1, $2, $3, $4, $5::timestamptz, NOW() + ($6::float8 * INTERVAL '1 hour')) RETURNING *`,
        [io.newId(), appId, w.version, w.previousVersion, w.previousLiveAt, w.hours],
    );
    return toWatch(rows[0]);
}

/**
 * Up to `limit` open watches (0 = every one), those looked at longest ago first (never looked at
 * before any), each stamped as looked at now: a pass that cannot take them all leaves the rest for
 * the next pass, and the ones it took go to the back of the line.
 */
async function openWatches(io: Io, limit: number): Promise<OpenWatch[]> {
    await io.ready();
    const { rows } = await io.db.query(
        `WITH picked AS (
            UPDATE studio_app_golive_watch SET checked_at = NOW()
             WHERE id IN (SELECT id FROM studio_app_golive_watch WHERE status = 'watching'
                           ORDER BY checked_at ASC NULLS FIRST, started_at, id LIMIT $1)
            RETURNING *)
         SELECT w.*, a.user_id AS owner_id, a.name AS app_name, a.organization_id, a.is_published, a.published_version AS live_version,
                a.published_definition
           FROM picked w JOIN studio_apps a ON a.id = w.app_id
          ORDER BY w.started_at, w.id`,
        [limit > 0 ? limit : null],
    );
    return rows.map((r) => ({
        ...toWatch(r), ownerId: String(r.owner_id), appName: String(r.app_name ?? ''), organizationId: typeof r.organization_id === 'string' ? r.organization_id : null,
        isPublished: r.is_published === true, liveVersion: intOrNull(r.live_version), publishedDefinition: objOf(r.published_definition),
    }));
}

/** Closes a watch that is still open; false when it was closed already (another replica, a newer go-live). */
async function closeWatch(io: Io, id: string, status: Exclude<WatchStatus, 'watching'>, findings: unknown[] = []): Promise<boolean> {
    await io.ready();
    const r = await io.db.query(
        `UPDATE studio_app_golive_watch SET status = $2, findings = $3::jsonb, closed_at = NOW(),
                alerted_at = CASE WHEN $2 = 'alerted' THEN NOW() ELSE alerted_at END
          WHERE id = $1 AND status = 'watching'`,
        [id, status, JSON.stringify(findings)],
    );
    return (r.rowCount ?? 0) > 0;
}

async function latestWatch(io: Io, appId: string): Promise<WatchRow | null> {
    await io.ready();
    const { rows } = await io.db.query(
        `SELECT * FROM studio_app_golive_watch WHERE app_id = $1 ORDER BY started_at DESC, id DESC LIMIT 1`, [appId],
    );
    return rows[0] ? toWatch(rows[0]) : null;
}

async function actionStats(io: Io, appId: string, version: number, window: Window): Promise<ActionStats[]> {
    const { rows } = await io.db.query(
        `SELECT action_id, origin, COUNT(*)::int AS runs, (COUNT(*) FILTER (WHERE status = 'error'))::int AS errors,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE duration_ms IS NOT NULL) AS p95
           FROM studio_app_action_runs WHERE ${RUNS_OF_VERSION}
          GROUP BY action_id, origin ORDER BY action_id, origin`,
        [appId, version, window.from, window.to],
    );
    return rows.map((r) => ({ actionId: String(r.action_id), origin: String(r.origin), runs: Number(r.runs), errors: Number(r.errors), p95Ms: r.p95 === null || r.p95 === undefined ? null : Number(r.p95) }));
}

async function errorCodes(io: Io, appId: string, version: number, window: Window): Promise<ActionCodes[]> {
    const { rows } = await io.db.query(
        `SELECT action_id, origin, array_agg(DISTINCT error_code ORDER BY error_code) AS codes
           FROM studio_app_action_runs WHERE ${RUNS_OF_VERSION} AND error_code IS NOT NULL
          GROUP BY action_id, origin ORDER BY action_id, origin`,
        [appId, version, window.from, window.to],
    );
    return rows.map((r) => ({ actionId: String(r.action_id), origin: String(r.origin), codes: Array.isArray(r.codes) ? r.codes.map(String) : [] }));
}

async function triggerRuns(io: Io, appId: string, version: number, window: Window): Promise<TriggerRuns[]> {
    const { rows } = await io.db.query(
        `SELECT trigger_id, COUNT(*)::int AS runs FROM studio_app_action_runs
          WHERE ${RUNS_OF_VERSION} AND origin = 'trigger' AND trigger_id IS NOT NULL
          GROUP BY trigger_id ORDER BY trigger_id`,
        [appId, version, window.from, window.to],
    );
    return rows.map((r) => ({ triggerId: String(r.trigger_id), runs: Number(r.runs) }));
}

type DropIo<F> = F extends (io: Io, ...rest: infer R) => unknown ? R : never;

export function makeGoLiveWatchStore(db: Queryable, opts: { ready?: () => Promise<unknown>; newId?: () => string } = {}) {
    const io: Io = { db, ready: opts.ready ?? (async () => {}), newId: opts.newId ?? (() => `glw_${crypto.randomUUID()}`) };
    return {
        startWatch: (...a: DropIo<typeof startWatch>) => startWatch(io, ...a),
        openWatches: (...a: DropIo<typeof openWatches>) => openWatches(io, ...a),
        closeWatch: (...a: DropIo<typeof closeWatch>) => closeWatch(io, ...a),
        latestWatch: (...a: DropIo<typeof latestWatch>) => latestWatch(io, ...a),
        actionStats: (...a: DropIo<typeof actionStats>) => actionStats(io, ...a),
        errorCodes: (...a: DropIo<typeof errorCodes>) => errorCodes(io, ...a),
        triggerRuns: (...a: DropIo<typeof triggerRuns>) => triggerRuns(io, ...a),
    };
}

export type GoLiveWatchStore = ReturnType<typeof makeGoLiveWatchStore>;

let singleton: GoLiveWatchStore | null = null;

/** The store on the server's database. */
export function goLiveWatchStore(): GoLiveWatchStore {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        singleton = makeGoLiveWatchStore(
            { query: (sql, params) => dbMod.run(sql, params) },
            { ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB() },
        );
    }
    return singleton;
}
