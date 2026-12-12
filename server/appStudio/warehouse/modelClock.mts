/**
 * The clock of the model tables (modelTables.mts): how far behind each raw table a source loads is
 * now, by the one rule of freshness.mts (sourceLagNow), and when a load last changed its rows; and
 * from those, for one model table, the lag of the stalest raw table it reads and when the last of
 * them changed (modelChecks.mts freshnessOf turns that into fresh, behind or late).
 */

import { loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { recipeRoots } from '../../core/dataEngine/queryCompilerRecipe.mts';
import type { DataRun } from '../../stores/studioAppData/dataJobQueue.mts';
import { sourceLagNow } from './freshness.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

/** The clock of the raw tables the sources load: the lag of each now, and when each last changed (ms). */
export type InputClock = { lags: Map<string, number>; changedAt: Map<string, number> };

/** How far behind the stalest raw table a model table reads is now (null: none has a lag), and when the last of them changed. */
export function inputsOf(model: Obj, t: Obj, clock: InputClock): { lag: number | null; changedAt: number | null } {
    const ids = recipeRoots(model, t).inputs;
    const known = ids.map((id) => clock.lags.get(id)).filter((n): n is number => n !== undefined);
    const changed = ids.map((id) => clock.changedAt.get(id)).filter((n): n is number => n !== undefined);
    return { lag: known.length ? Math.max(...known) : null, changedAt: changed.length ? Math.max(...changed) : null };
}

/**
 * The clock of every raw table a source loads: its lag now by the one rule of freshness.mts
 * (sourceLagNow: a push source by its oldest waiting event, any other by its last complete run),
 * and when a load last changed its rows (a run that wrote, deleted or updated a row; one still
 * running counts as now).
 */
export function clockOf(model: Obj, loads: readonly DataRun[], waiting: Map<string, number> | null, now = Date.now()): InputClock {
    const pushed = new Map(loadSources(model).filter((c) => c.kind === 'push').map((c) => [str(isObject(c.load) ? c.load.target : ''), str(c.id)]));
    const lags = new Map<string, number>();
    for (const [target, sourceId] of pushed) {
        const lag = sourceLagNow({ push: true, lastDone: null, oldestWaitingSeconds: waiting?.get(sourceId) ?? null }, now);
        if (target && lag !== null) lags.set(target, lag);
    }
    const changedAt = new Map<string, number>();
    for (const r of loads) {
        if (!pushed.has(r.tableId) && !lags.has(r.tableId)) addRunLag(lags, r, now);
        if (wroteRows(r) && !changedAt.has(r.tableId)) changedAt.set(r.tableId, r.endedAt ? Date.parse(r.endedAt) : now);
    }
    return { lags, changedAt };
}

/** Whether a load wrote, updated or deleted a row. */
const wroteRows = (r: DataRun): boolean => (Number(r.inserted) || 0) + (Number(r.updated) || 0) + (Number(r.deleted) || 0) > 0;

/** The lag of a raw table from its newest complete run, when that run is one. */
function addRunLag(lags: Map<string, number>, r: DataRun, now: number): void {
    if (r.status !== 'done' || r.truncated) return;
    const lag = sourceLagNow({ push: false, lastDone: r, oldestWaitingSeconds: null }, now);
    if (lag !== null) lags.set(r.tableId, lag);
}
