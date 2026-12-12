/**
 * Who a load runs as, and whether a source may load (studio_app_wh_sources, DDL in
 * stores/studioAppData/warehouseSchema.mts).
 *
 * A LOAD RUNS AS THE APP'S OWNER: it reads the source with the owner's saved connection and
 * writes the owner's raw table. So a source loads only when the CURRENT owner confirmed it: the
 * row names the owner who confirmed (`confirmed_owner`), and a claim compares it with the app's
 * owner of that moment (dataJobs.mts). After a transfer of the app, or when the owner leaves and
 * the app goes to someone else, the two differ and every source waits until the new owner
 * confirms. A Solution installs its sources paused (the data model part, dataModelPart.mts), and
 * a new source has no row: it waits for its owner's confirmation too. A paused source loads
 * nothing until its owner resumes it. A save that changes where a source reads or with which saved
 * connection (connectionOf) takes its confirmation away: the owner confirms the new address again.
 *
 * THE SCHEDULE'S CLOCK. The row keeps the source's schedule (`schedule_minutes`, copied from the
 * data model on every save and on a confirmation) and when the schedule last queued a load
 * (`last_queued_at`), so the clock finds the due sources in one query without reading a model.
 */

import { createRequire } from 'node:module';

import { loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { freshnessTargetOf, minPollSeconds } from './freshness.mts';

const nodeRequire = createRequire(import.meta.url);
const { stableStringify } = nodeRequire('../../utils/stableJson') as { stableStringify: (v: unknown, o?: { undefined?: 'drop' | 'null' }) => string | undefined };

type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export type SourceState = {
    sourceId: string; confirmedOwner: string | null; confirmedAt: string | null;
    /** For a database source: the host its saved connection pointed at when the owner confirmed it. */
    confirmedHost: string | null;
    paused: boolean; pausedReason: string | null; lastQueuedAt: string | null;
};

export type SourceBlock = 'unconfirmed' | 'paused' | null;

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' && v ? v : null));

function stateOf(r: Record<string, unknown>): SourceState {
    return {
        sourceId: String(r.source_id), confirmedOwner: typeof r.confirmed_owner === 'string' ? r.confirmed_owner : null,
        confirmedAt: iso(r.confirmed_at), confirmedHost: typeof r.confirmed_host === 'string' && r.confirmed_host ? r.confirmed_host : null, paused: r.paused === true,
        pausedReason: typeof r.paused_reason === 'string' ? r.paused_reason : null, lastQueuedAt: iso(r.last_queued_at),
    };
}

/** The schedule of a source in minutes, or null without one. */
export function scheduleMinutesOf(source: unknown): number | null {
    const load = source && typeof source === 'object' ? (source as Record<string, unknown>).load : null;
    const schedule = load && typeof load === 'object' ? (load as Record<string, unknown>).schedule : null;
    const every = schedule && typeof schedule === 'object' ? Number((schedule as Record<string, unknown>).everyMinutes) : NaN;
    return Number.isInteger(every) && every > 0 ? every : null;
}

/**
 * Copy the schedule of every source of `model` onto its row (a source the model no longer has, or
 * one without a schedule, gets none). `run` is the core database, or the transaction of a data
 * model save so the row and the model commit together.
 */
export async function syncSchedulesIn(run: Run, appId: string, model: unknown): Promise<void> {
    const list = loadSources(model).map((c) => ({ id: String(c.id), m: scheduleMinutesOf(c), f: freshnessTargetOf(c) }));
    await run(
        `UPDATE studio_app_wh_sources s SET schedule_minutes = (SELECT (e->>'m')::int FROM jsonb_array_elements($2::jsonb) e WHERE e->>'id' = s.source_id),
                fresh_target_minutes = (SELECT (e->>'f')::int FROM jsonb_array_elements($2::jsonb) e WHERE e->>'id' = s.source_id)
          WHERE s.app_id = $1`,
        [appId, JSON.stringify(list)],
    );
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Where a source reads and with what: its address, method and parameters, the saved connection it
 * signs in with, its integration and tool, and its file. A confirmation is for exactly this; the
 * mapping (key, fields, paging paths, schedule) may change under it.
 */
export function connectionOf(source: unknown): string {
    const s = isObj(source) ? source : {};
    const file = isObj(s.file) ? s.file : {};
    // Key order does not count: a model read back from JSONB has its keys in another order than a client sends.
    return String(stableStringify([s.kind, s.url, s.method, s.params, s.auth, s.integrationId, s.tool, s.fixedArgs, file.attachmentId, s.database]));
}

/** The sources of `next` that read somewhere else, or with something else, than in `previous`. */
export function changedConnections(previous: unknown, next: unknown): string[] {
    const before = new Map(loadSources(previous).map((c) => [String(c.id), connectionOf(c)]));
    return loadSources(next).filter((c) => before.has(String(c.id)) && before.get(String(c.id)) !== connectionOf(c)).map((c) => String(c.id));
}

/** A changed source waits for its owner again: its confirmation goes (in the save's transaction). */
export async function resetConfirmationsIn(run: Run, appId: string, sourceIds: readonly string[]): Promise<void> {
    if (!sourceIds.length) return;
    await run(
        'UPDATE studio_app_wh_sources SET confirmed_owner = NULL, confirmed_at = NULL, confirmed_host = NULL WHERE app_id = $1 AND source_id = ANY($2::text[])',
        [appId, [...sourceIds]],
    );
}

/** Why a source may not load for an app owned by `ownerId` now, or null when it may. */
export function sourceBlock(state: SourceState | null | undefined, ownerId: string): SourceBlock {
    if (!state || state.confirmedOwner !== ownerId) return 'unconfirmed';
    return state.paused ? 'paused' : null;
}

export function makeSourceStates(run: Run, ready: () => Promise<unknown> = async () => {}) {
    /** The state of every source of an app that has one. */
    async function statesOf(appId: string): Promise<Map<string, SourceState>> {
        await ready();
        const { rows } = await run('SELECT * FROM studio_app_wh_sources WHERE app_id = $1', [appId]);
        return new Map(rows.map((r) => [String(r.source_id), stateOf(r)]));
    }

    /**
     * The owner confirms the sources: they may load, and run as `ownerId`. A confirmation resumes a
     * paused source, and keeps for each database source the host it was confirmed with (`hosts`, by
     * source id: the host the model names, databasePin.mts).
     */
    async function confirm(appId: string, ownerId: string, sourceIds: readonly string[], hosts: Readonly<Record<string, string | null>> = {}): Promise<void> {
        await ready();
        if (!sourceIds.length) return;
        const list = sourceIds.map((id) => ({ id, host: Object.hasOwn(hosts, id) ? hosts[id] : null }));
        await run(
            `INSERT INTO studio_app_wh_sources (app_id, source_id, confirmed_owner, confirmed_at, confirmed_host, paused, paused_reason)
             SELECT $1, e->>'id', $2, NOW(), e->>'host', FALSE, NULL FROM jsonb_array_elements($3::jsonb) AS e
             ON CONFLICT (app_id, source_id) DO UPDATE SET confirmed_owner = EXCLUDED.confirmed_owner, confirmed_at = NOW(), confirmed_host = EXCLUDED.confirmed_host, paused = FALSE, paused_reason = NULL`,
            [appId, ownerId, JSON.stringify(list)],
        );
    }

    /** Pause sources (or resume them with `paused` false, which keeps who confirmed). */
    async function setPaused(appId: string, sourceIds: readonly string[], paused: boolean, reason: string | null): Promise<void> {
        await ready();
        if (!sourceIds.length) return;
        await run(
            `INSERT INTO studio_app_wh_sources (app_id, source_id, paused, paused_reason)
             SELECT $1, s, $2, $3 FROM unnest($4::text[]) AS s
             ON CONFLICT (app_id, source_id) DO UPDATE SET paused = EXCLUDED.paused, paused_reason = EXCLUDED.paused_reason`,
            [appId, paused, paused ? reason : null, [...sourceIds]],
        );
    }

    /** The schedule queued a load of the source now. */
    async function markQueued(appId: string, sourceId: string): Promise<void> {
        await ready();
        await run('UPDATE studio_app_wh_sources SET last_queued_at = NOW() WHERE app_id = $1 AND source_id = $2', [appId, sourceId]);
    }

    /**
     * Sources whose schedule is due: confirmed by the current owner, not paused, with a schedule,
     * and not queued within it. The clock asks this every tick, so the database filters: a source
     * without a schedule, or one queued a minute ago, costs nothing.
     */
    async function runnable(): Promise<Array<{ appId: string; ownerId: string; orgId: string | null; state: SourceState }>> {
        await ready();
        const { rows } = await run(
            `SELECT s.*, a.user_id AS owner_id, a.organization_id AS org_id FROM studio_app_wh_sources s
               JOIN studio_apps a ON a.id = s.app_id
              WHERE s.confirmed_owner = a.user_id AND NOT s.paused AND s.schedule_minutes > 0 AND a.twin_of IS NULL
                AND (s.last_queued_at IS NULL OR s.last_queued_at <= NOW() - GREATEST(s.schedule_minutes * 60, $1::int) * INTERVAL '1 second')
              ORDER BY s.last_queued_at NULLS FIRST LIMIT 500`,
            [minPollSeconds()],
        );
        return rows.map((r) => ({ appId: String(r.app_id), ownerId: String(r.owner_id), orgId: typeof r.org_id === 'string' ? r.org_id : null, state: stateOf(r) }));
    }

    /** The schedules of the app's sources as its data model says (the clock reads them from the row). */
    async function syncSchedules(appId: string, model: unknown): Promise<void> {
        await ready();
        await syncSchedulesIn(run, appId, model);
    }

    return { statesOf, confirm, setPaused, markQueued, runnable, syncSchedules };
}

export type SourceStates = ReturnType<typeof makeSourceStates>;

let singleton: SourceStates | null = null;

export function sourceStates(): SourceStates {
    if (!singleton) {
        singleton = makeSourceStates(
            (sql, params) => (nodeRequire('../../db') as { run: Run }).run(sql, params),
            () => (nodeRequire('../../stores/studioAppData/schema') as { initDB: () => Promise<unknown> }).initDB(),
        );
    }
    return singleton;
}
