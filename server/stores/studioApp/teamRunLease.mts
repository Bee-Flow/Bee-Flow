/**
 * stores/studioApp/teamRunLease.mts: at most ONE team run per app at a time, on every replica
 * (studio_app_team_runs, DDL in ./platformSchema.mts).
 *
 * A team run hands the parts of an app to its agents and keeps who owns what in the memory of
 * the process that runs it. Two runs on one app would each hand out the same parts, so a run
 * first takes the app's lease and keeps it alive while it works:
 *
 *   acquire(appId, runId)    true when this run holds the lease now: there was none, or the one
 *                            there was not kept alive for `staleMs` (its process is gone)
 *   heartbeat(appId, runId)  keep it alive; false when this run no longer holds it
 *   release(appId, runId)    give it back (only this run's own)
 *
 * One row per app and no person in it: who started a run is in the usage log.
 * Each call is one statement, so two replicas asking at the same moment get one yes. Plain
 * TypeScript that imports nothing: the database arrives as `db`, the init as `ready`.
 */

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null; affectedRows?: number }>;
}

/** A run that sent no heartbeat for this long is gone: its lease may be taken. */
export const TEAM_RUN_STALE_MS = 90_000;
/** How often a run keeps its lease alive. */
export const TEAM_RUN_HEARTBEAT_MS = 20_000;

const changed = (r: { rowCount?: number | null; affectedRows?: number }): number => r.rowCount ?? r.affectedRows ?? 0;

export function makeTeamRunLease(db: Queryable, opts: { ready?: () => Promise<unknown>; staleMs?: number } = {}) {
    const ready = opts.ready ?? (async () => undefined);
    const staleSeconds = Math.max(1, Math.round((opts.staleMs ?? TEAM_RUN_STALE_MS) / 1000));

    async function acquire(appId: string, runId: string): Promise<boolean> {
        await ready();
        const { rows } = await db.query(
            `INSERT INTO studio_app_team_runs (app_id, run_id) VALUES ($1, $2)
             ON CONFLICT (app_id) DO UPDATE SET run_id = EXCLUDED.run_id, started_at = NOW(), heartbeat_at = NOW()
             WHERE studio_app_team_runs.heartbeat_at < NOW() - ($3::int * INTERVAL '1 second')
             RETURNING run_id`,
            [appId, runId, staleSeconds]);
        return rows.length > 0 && rows[0].run_id === runId;
    }

    async function heartbeat(appId: string, runId: string): Promise<boolean> {
        await ready();
        const r = await db.query(`UPDATE studio_app_team_runs SET heartbeat_at = NOW() WHERE app_id = $1 AND run_id = $2`, [appId, runId]);
        return changed(r) > 0;
    }

    async function release(appId: string, runId: string): Promise<void> {
        await ready();
        await db.query(`DELETE FROM studio_app_team_runs WHERE app_id = $1 AND run_id = $2`, [appId, runId]);
    }

    /** The run that holds the app's lease now, or null. */
    async function holder(appId: string): Promise<string | null> {
        await ready();
        const { rows } = await db.query(
            `SELECT run_id FROM studio_app_team_runs WHERE app_id = $1 AND heartbeat_at >= NOW() - ($2::int * INTERVAL '1 second')`, [appId, staleSeconds]);
        return rows.length ? String(rows[0].run_id) : null;
    }

    return { acquire, heartbeat, release, holder };
}

export type TeamRunLease = ReturnType<typeof makeTeamRunLease>;
