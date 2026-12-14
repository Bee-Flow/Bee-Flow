/**
 * The owner's switches of time and pairs on model tables, each a change of the data model that the
 * validator checks (dataModel/modelTimeValidate.mts), audited as `studio_wh_model_time`:
 *
 *   setHistory   "keep history" of columns of a table of things (modelHistory.mts); a refresh is
 *                queued so the history table exists and, with `changedOn`, is backfilled
 *   makePicture  a new model table that keeps a picture of a table every day, week or month
 *                (recipeSteps/picture.mts, modelPicture.mts): its recipe is the table and a picture
 *                step, one row per thing and period (its grain), refreshed after the table
 *   setBridge    a table in between (one row per pair) that a measure may cross (measurePaths.mts)
 *
 * LAYER: appStudio/warehouse.
 */

import { createRequire } from 'node:module';

import { isModelTable, isRawTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { planRecipe } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { PICTURE_EVERY, PICTURE_OF, PICTURE_PERIOD } from '../../core/dataEngine/recipeSteps/picture.mts';
import { lockedModelAccess } from './modelAccess.mts';
import { checksWithGrain } from './modelChecks.mts';
import { assertWarehouse, freshKey, queueRefresh, realModelDeps, saveOrThrow, type ModelApp, type ModelDeps } from './modelTables.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const { newTableId, newFieldId } = nodeRequire('../../core/dataEngine/dataModel/ids') as { newTableId: () => string; newFieldId: () => string };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

export type Every = 'day' | 'week' | 'month';

function modelTableOf(model: Obj | null, tableId: string): Obj {
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    return t;
}

function withTable(model: Obj, next: Obj): Obj {
    return { ...model, tables: tablesOf(model).map((x) => (x.id === next.id ? next : x)) };
}

const targetOf = (app: ModelApp) => ({ type: 'studio_app' as const, id: app.id, orgId: app.organizationId ?? null });

/** Keep history of `columns` of a table of things (none: stop keeping it; the save's migration removes the history kept, dataModel/migrationHistory.mts). */
export async function setHistory(app: ModelApp, tableId: string, input: { columns: string[]; changedOn?: string | null }, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string; jobId: string | null }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    const t = modelTableOf(model, tableId);
    const { history: _old, ...rest } = t;
    const columns = [...new Set(input.columns)];
    const next = columns.length ? { ...rest, history: { columns, ...(input.changedOn ? { changedOn: input.changedOn } : {}) } } : rest;
    await saveOrThrow(app, withTable(model as Obj, next), deps);
    await deps.audit('studio_wh_model_time', targetOf(app), userId, { tableId, kind: 'history', columns: columns.length, on: columns.length > 0 });
    // The history table is made (and backfilled) by a refresh; switching it off needs none.
    const jobId = columns.length ? (await queueRefresh(app, tableId, 'history', deps)).jobId : null;
    return { tableId, jobId };
}

/** The model with a new model table that keeps a picture of `from` every period. */
export function modelWithPicture(model: Obj | null, input: { from: string; every: Every; name?: string }): { model: Obj; tableId: string } {
    const source = tablesOf(model).find((t) => t.id === input.from && (isModelTable(t) || isRawTable(t)));
    if (!model || !source) throw new HttpError(404, 'table_not_found', 'This app has no table with that id.');
    if (!PICTURE_EVERY.includes(input.every)) throw new HttpError(422, 'invalid_picture', `A picture is kept every ${PICTURE_EVERY.join(', ')}.`);
    const sourceName = str(source.name, str(source.key)).replace(/\s*\(raw\)\s*$/i, '');
    const name = (input.name?.trim() || `${sourceName} per ${input.every}`).slice(0, 120);
    const own = (Array.isArray(source.fields) ? source.fields.filter(isObject) : [])
        .filter((f) => f.key !== PICTURE_PERIOD && f.key !== PICTURE_OF && f.type !== 'relation')
        .map((f) => ({ id: newFieldId(), key: str(f.key), name: str(f.name, str(f.key)), type: str(f.type, 'text') }));
    const fields = [...own, { id: newFieldId(), key: PICTURE_PERIOD, name: 'Period', type: 'date' }, { id: newFieldId(), key: PICTURE_OF, name: 'Picture of', type: 'text' }];
    const id = newTableId();
    const base: Obj = {
        id, key: freshKey(model, name), name, layer: 'model', access: lockedModelAccess(),
        recipe: { steps: [{ from: str(source.id) }, { picture: { every: input.every } }], refresh: 'after_upstream' }, fields,
    };
    const table = { ...base, checks: checksWithGrain(base, { fields: [PICTURE_OF, PICTURE_PERIOD], severity: 'block' }) };
    const plan = planRecipe(model, table);
    if (plan.errors.length) throw new HttpError(422, 'invalid_recipe', plan.errors[0], { errors: plan.errors.slice(0, 10) });
    return { model: { ...model, tables: [...tablesOf(model), table] }, tableId: id };
}

/** A new model table with a picture of a table every day, week or month; its first picture is queued. */
export async function makePicture(app: ModelApp, input: { from: string; every: Every; name?: string }, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string; jobId: string }> {
    await assertWarehouse(app, deps);
    const made = modelWithPicture(await deps.getModel(app), input);
    await saveOrThrow(app, made.model, deps);
    await deps.audit('studio_wh_model_time', targetOf(app), userId, { tableId: made.tableId, kind: 'picture', every: input.every, on: true });
    const queued = await queueRefresh(app, made.tableId, 'created', deps);
    return { tableId: made.tableId, jobId: queued.jobId };
}

/** Mark a model table as a table in between (one row per pair), or take that away. */
export async function setBridge(app: ModelApp, tableId: string, input: { bridge: boolean }, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    const t = modelTableOf(model, tableId);
    const { bridge: _old, ...rest } = t;
    await saveOrThrow(app, withTable(model as Obj, input.bridge ? { ...rest, bridge: true } : rest), deps);
    await deps.audit('studio_wh_model_time', targetOf(app), userId, { tableId, kind: 'bridge', on: input.bridge });
    return { tableId };
}
