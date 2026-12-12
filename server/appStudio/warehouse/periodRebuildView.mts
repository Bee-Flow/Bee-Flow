/**
 * The owner's side of "rebuild from … to …" (periodRebuild.mts says what a rebuild does): how many
 * rows a period holds now and after, and the job that rebuilds it. The routes are
 * routes/studioWarehouseRebuild.mts.
 */

import { createRequire } from 'node:module';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { assertWarehouse, realModelDeps, type ModelApp, type ModelDeps } from './modelTables.mts';
import { inPeriod, isDay, periodFields, rebuiltRowsSql, REBUILD_TRIGGER, type Period } from './periodRebuild.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);

/** What is wrong with a period for a model table, as a refusal (422). */
function periodRefusal(t: Obj, p: Period): Error | null {
    if (!periodFields(t).some((f) => f.key === p.field)) return new HttpError(422, 'period_field', 'Choose a date field of this table to rebuild a period by.');
    if (!isDay(p.from) || !isDay(p.to) || p.from > p.to) return new HttpError(422, 'period_range', 'The period runs from a date to the same or a later date.');
    return null;
}

async function modelTable(app: ModelApp, tableId: string, deps: ModelDeps): Promise<{ model: Obj; t: Obj }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    return { model, t };
}

export type PeriodPreview = Period & { rowsNow: number; rowsAfter: number | null };

/** How many rows the period holds now and would hold after a rebuild (the header). */
export async function previewPeriod(app: ModelApp, tableId: string, p: Period, deps: ModelDeps = realModelDeps()): Promise<PeriodPreview> {
    const { model, t } = await modelTable(app, tableId, deps);
    const refusal = periodRefusal(t, p);
    if (refusal) throw refusal;
    const live = inPeriod('l', p);
    const now = await deps.read(app, `SELECT count(*) AS n FROM ${qi(String(t.key))} AS "l" WHERE ${live.sql}`, live.params)
        .catch(() => { throw new HttpError(409, 'table_not_filled', 'This model table has no rows yet: refresh it first.'); });
    const after = rebuiltRowsSql(model, t, p);
    // The recipe made again can take longer than a preview may: then the count waits for the rebuild itself.
    const rows = await deps.read(app, `SELECT count(*) AS n FROM (${after.sql}) AS "a" WHERE ${inPeriod('a', p).sql}`, [...after.params, p.from, p.to]).catch(() => null);
    return { ...p, rowsNow: Number(now[0]?.n ?? 0), rowsAfter: rows ? Number(rows[0]?.n ?? 0) : null };
}

/** Queue the rebuild of a period (the header); audited. */
export async function queuePeriodRebuild(app: ModelApp, tableId: string, p: Period, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ jobId: string }> {
    const { t } = await modelTable(app, tableId, deps);
    const refusal = periodRefusal(t, p);
    if (refusal) throw refusal;
    const runs = (await deps.queue.listRuns(app.id, { kind: 'refresh', limit: 200 })).filter((r) => r.tableId === tableId);
    if (runs.some((r) => r.status === 'queued' || r.status === 'running')) throw new HttpError(409, 'refresh_busy', 'A refresh of this table is queued or running; rebuild the period once it is done.');
    if (runs[0]?.errorCode === 'check_held') throw new HttpError(409, 'held_waiting', 'New rows of this table wait for your decision; decide on them first.');
    const { jobId } = await deps.queue.enqueue({ appId: app.id, orgId: app.organizationId ?? null, tableId, kind: 'refresh', lane: 'write', trigger: REBUILD_TRIGGER, payload: { ...p } });
    await deps.audit('studio_wh_period_rebuild', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId, jobId, field: p.field, from: p.from, to: p.to });
    return { jobId };
}

