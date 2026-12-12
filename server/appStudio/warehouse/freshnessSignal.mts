/**
 * The freshness of the tables as a signal of the watch after a go-live (goLive/watch.mts
 * WatchSignal): a raw table behind the goal its owner set. The watch of a new live version asks it
 * on each pass; a finding names the table (by its name) and how many minutes behind it is against
 * its goal: `{ code: 'table_late', table, now: minutes behind, before: goal in minutes }`, never a
 * value of a row. The state is the one the freshness pass keeps (freshness.mts), so the signal and
 * the owner's notice agree.
 */

import { createRequire } from 'node:module';
import type { WatchContext, WatchFinding, WatchSignal } from '../goLive/watch.mts';
import { sourceLagNow } from './freshness.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[] }>;

export const TABLE_LATE_FINDING = 'table_late';

export type LateTable = { name: string; lagMinutes: number; targetMinutes: number };

export interface FreshnessSignalDeps {
    /** The tables of the app that are behind their goal now. */
    lateTables(appId: string): Promise<LateTable[]>;
}

export function defaultFreshnessSignalDeps(): FreshnessSignalDeps {
    return {
        lateTables: async (appId) => {
            const run: Run = (sql, params) => (nodeRequire('../../db') as { run: Run }).run(sql, params);
            await (nodeRequire('../../stores/studioAppData/schema') as { initDB: () => Promise<unknown> }).initDB();
            const { rows } = await run(
                `SELECT s.source_id, s.fresh_target_minutes, a.user_id, j.ended_at, j.lag_seconds
                   FROM studio_app_wh_sources s JOIN studio_apps a ON a.id = s.app_id
                   LEFT JOIN LATERAL (SELECT ended_at, lag_seconds FROM studio_app_table_jobs WHERE app_id = s.app_id AND source_id = s.source_id AND kind = 'load' AND status = 'done' AND truncated = FALSE ORDER BY id DESC LIMIT 1) j ON TRUE
                  WHERE s.app_id = $1 AND s.fresh_state = 'late' AND s.fresh_target_minutes > 0 AND a.twin_of IS NULL`,
                [appId],
            );
            if (!rows.length) return [];
            const ownerId = String(rows[0].user_id);
            const model = (await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null> }).getDataModel(appId, ownerId))?.model ?? null;
            const conns = model && Array.isArray(model.connectors) ? model.connectors as Obj[] : [];
            const tables = model && Array.isArray(model.tables) ? model.tables as Obj[] : [];
            const pushIds = rows.map((r) => String(r.source_id)).filter((id) => conns.some((c) => c.id === id && c.kind === 'push'));
            const waiting = pushIds.length ? await (nodeRequire('./inbox.mts') as typeof import('./inbox.mts')).waitingAges({ id: appId, userId: ownerId }, pushIds) : null;
            return rows.flatMap((r) => lateOf(r, conns, tables, waiting, Date.now()));
        },
    };
}

/** When a run ended, as the database or a driver gives it: a Date or a text. */
const endedOf = (v: unknown): Date | string | null => (v instanceof Date || (typeof v === 'string' && v) ? v : null);

/**
 * One source behind its goal as a table of the model, or nothing when the table is gone. Its lag is
 * the one rule of freshness.mts (sourceLagNow): a push source by its oldest waiting event.
 */
export function lateOf(r: Obj, conns: Obj[], tables: Obj[], waiting: Map<string, number> | null, now: number): LateTable[] {
    const source = conns.find((c) => c.id === r.source_id);
    const target = (source?.load as Obj | undefined)?.target;
    const found = tables.find((t) => t.id === target);
    if (!found) return [];
    const lagSeconds = r.lag_seconds === null || r.lag_seconds === undefined ? null : Number(r.lag_seconds);
    const lag = sourceLagNow({ push: source?.kind === 'push', lastDone: { lagSeconds, endedAt: endedOf(r.ended_at) }, oldestWaitingSeconds: waiting?.get(String(r.source_id)) ?? null }, now);
    return [{ name: String(found.name || found['key']), lagMinutes: Math.ceil((lag ?? 0) / 60), targetMinutes: Number(r.fresh_target_minutes) }];
}

export function freshnessSignal(deps: FreshnessSignalDeps = defaultFreshnessSignalDeps()): WatchSignal {
    return {
        name: TABLE_LATE_FINDING,
        async read(ctx: WatchContext): Promise<WatchFinding[]> {
            return (await deps.lateTables(ctx.appId)).map((t) => ({ code: TABLE_LATE_FINDING, table: t.name, now: t.lagMinutes, before: t.targetMinutes }));
        },
    };
}
