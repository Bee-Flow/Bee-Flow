/**
 * The pass over the freshness goals of the tables (freshness.mts says what the lag is): the state of
 * every source with a goal, and one notice per change of state (freshnessNotice.mts). The worker's
 * sweep asks for it (dataJobs.mts) and it runs at most once a minute.
 */

import { createRequire } from 'node:module';
import { loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { freshnessOf, sourceLagNow } from './freshness.mts';
import { sendFreshnessNotice } from './freshnessNotice.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);


export type GoalRow = {
    appId: string; sourceId: string; ownerId: string; orgId: string | null; state: string | null; targetMinutes: number;
    lagSeconds: number | null; endedAt: string | null;
};

export interface PassDeps {
    /** The confirmed, running sources that have a goal, each with the lag its last complete run ended with. */
    goals(): Promise<GoalRow[]>;
    /** The data model of an app (read once per app and pass), or null. */
    model(appId: string, ownerId: string): Promise<Obj | null>;
    /** For the push sources of one app, in one go: the age in seconds of the oldest waiting event of each (0 when none); null when unknown. */
    waitingAges(appId: string, ownerId: string, sourceIds: readonly string[]): Promise<Map<string, number> | null>;
    setState(appId: string, sourceId: string, state: 'fresh' | 'late'): Promise<void>;
    notify: typeof sendFreshnessNotice;
    availability(orgId: string | null): Promise<boolean>;
    now(): number;
}

type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[] }>;

export function realPassDeps(): PassDeps {
    const run: Run = (sql, params) => (nodeRequire('../../db') as { run: Run }).run(sql, params);
    const ready = () => (nodeRequire('../../stores/studioAppData/schema') as { initDB: () => Promise<unknown> }).initDB();
    return {
        goals: async () => {
            await ready();
            const { rows } = await run(
                `SELECT s.app_id, s.source_id, s.fresh_state, s.fresh_target_minutes, a.user_id, a.organization_id, j.ended_at, j.lag_seconds
                   FROM studio_app_wh_sources s JOIN studio_apps a ON a.id = s.app_id
                   LEFT JOIN LATERAL (SELECT ended_at, lag_seconds FROM studio_app_table_jobs
                                       WHERE app_id = s.app_id AND source_id = s.source_id AND kind = 'load' AND status = 'done' AND truncated = FALSE
                                       ORDER BY id DESC LIMIT 1) j ON TRUE
                  WHERE s.fresh_target_minutes > 0 AND s.confirmed_owner = a.user_id AND NOT s.paused AND a.twin_of IS NULL LIMIT 1000`,
                [],
            );
            return rows.map((r) => ({
                appId: String(r.app_id), sourceId: String(r.source_id), ownerId: String(r.user_id), orgId: typeof r.organization_id === 'string' ? r.organization_id : null,
                state: typeof r.fresh_state === 'string' ? r.fresh_state : null, targetMinutes: Number(r.fresh_target_minutes),
                lagSeconds: r.lag_seconds === null || r.lag_seconds === undefined ? null : Number(r.lag_seconds),
                endedAt: r.ended_at instanceof Date ? r.ended_at.toISOString() : typeof r.ended_at === 'string' ? r.ended_at : null,
            }));
        },
        model: async (appId, ownerId) => (await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null> }).getDataModel(appId, ownerId))?.model ?? null,
        waitingAges: (appId, ownerId, sourceIds) => (nodeRequire('./inbox.mts') as typeof import('./inbox.mts')).waitingAges({ id: appId, userId: ownerId }, sourceIds),
        setState: async (appId, sourceId, state) => { await run('UPDATE studio_app_wh_sources SET fresh_state = $3, fresh_changed_at = NOW() WHERE app_id = $1 AND source_id = $2', [appId, sourceId, state]); },
        notify: sendFreshnessNotice,
        availability: async (orgId) => (await (nodeRequire('./warehouseSwitch.mts') as typeof import('./warehouseSwitch.mts')).warehouseAvailability(orgId)).ok,
        now: () => Date.now(),
    };
}

/** The raw table of a source of the model, by its name, and whether the source is pushed; null when it is gone. */
function tableOf(model: Obj | null, sourceId: string): { name: string; push: boolean } | null {
    const source = loadSources(model).find((c) => c.id === sourceId);
    const tables = model && Array.isArray(model.tables) ? model.tables as unknown[] : [];
    const table = source && isObject(source.load) ? tables.find((t): t is Obj => isObject(t) && t.id === (source.load as Obj).target) : null;
    return table ? { name: String(table.name || table['key']), push: source?.kind === 'push' } : null;
}

/** The goals grouped by app, in the order they came. */
function byApp(goals: readonly GoalRow[]): GoalRow[][] {
    const out = new Map<string, GoalRow[]>();
    for (const g of goals) out.set(g.appId, [...(out.get(g.appId) ?? []), g]);
    return [...out.values()];
}

/**
 * One pass: the state of every source with a goal, and a notice for each change. The first reading
 * of a source that is inside its goal says nothing (it was never late); a first reading that is
 * late is a change. Each app's model is read once, and the waiting events of all its push sources
 * in one go. The lag is the one rule of freshness.mts (sourceLagNow). Answers how many notices were sent.
 */
export async function freshnessPass(deps: PassDeps = realPassDeps()): Promise<number> {
    let sent = 0;
    const open = new Map<string, Promise<boolean>>();
    for (const goals of byApp(await deps.goals())) {
        const first = goals[0];
        const key = first.orgId || '';
        if (!open.has(key)) open.set(key, deps.availability(first.orgId));
        if (!(await open.get(key))) continue;
        const model = await deps.model(first.appId, first.ownerId);
        const tables = new Map(goals.map((g) => [g.sourceId, tableOf(model, g.sourceId)]));
        const pushIds = goals.filter((g) => tables.get(g.sourceId)?.push).map((g) => g.sourceId);
        const waiting = pushIds.length ? await deps.waitingAges(first.appId, first.ownerId, pushIds) : null;
        for (const g of goals) {
            const info = tables.get(g.sourceId);
            if (!info) continue;
            const lag = sourceLagNow({ push: info.push, lastDone: { lagSeconds: g.lagSeconds, endedAt: g.endedAt }, oldestWaitingSeconds: waiting?.get(g.sourceId) ?? null }, deps.now());
            sent += await settle(g, info.name, lag, deps);
        }
    }
    return sent;
}

/** Keep the state of one source and send a notice when it changed (not for a first reading inside the goal). */
async function settle(g: GoalRow, table: string, lag: number | null, deps: PassDeps): Promise<number> {
    const state = freshnessOf(lag, g.targetMinutes).state;
    if ((state !== 'late' && state !== 'fresh') || state === g.state) return 0;
    await deps.setState(g.appId, g.sourceId, state);
    if (state === 'fresh' && g.state === null) return 0;
    await deps.notify({ ownerId: g.ownerId, appId: g.appId, state, table, lagSeconds: lag ?? 0 });
    return 1;
}

let lastPass = 0;
/** The worker's sweep asks every tick; the pass runs at most once a minute. Never throws. */
export async function maybeFreshnessPass(now = Date.now(), deps?: PassDeps): Promise<number> {
    if (now - lastPass < 60_000) return 0;
    lastPass = now;
    try {
        return await freshnessPass(deps);
    } catch (e) {
        (nodeRequire('../../telemetry/log') as { warn: (m: string) => void }).warn(`[warehouse-freshness] the pass failed (${(e as Error)?.name || 'error'})`);
        return 0;
    }
}

/** Test seam: let the next `maybeFreshnessPass` run. */
export function _resetFreshnessClock(): void {
    lastPass = 0;
}
