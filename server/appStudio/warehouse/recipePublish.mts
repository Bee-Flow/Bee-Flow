/**
 * The summary before "Publish changes" of a model table's draft steps (routes/studioWarehouse.mts
 * POST .../models/:tableId/compare): the rows the draft gives laid next to the live table, as rows
 * changed, new and gone (goLive/recipeReconcile.mts publishCounts). Read as the owner, in the read-only
 * preview transaction; counts only; nothing is saved. Publishing itself is modelTables.mts
 * setModelRecipe with `publish: true`.
 */

import { createRequire } from 'node:module';
import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { compileRecipe, planRecipe } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { publishCounts, type PublishCounts } from '../goLive/recipeReconcile.mts';
import { assertWarehouse, candidateOf, realModelDeps, type ModelApp, type ModelDeps } from './modelTables.mts';
import { rowIdKeyOf } from './rawRows.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * What publishing draft steps would change (the summary before "Publish changes"): the rows the draft
 * gives laid next to the live table, as rows changed, new and gone (goLive/recipeReconcile.mts
 * publishCounts). Read as the owner; counts only; nothing is saved.
 */
export async function compareModelRecipe(app: ModelApp, tableId: string, input: { steps: unknown[] }, deps: ModelDeps = realModelDeps()): Promise<PublishCounts> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const draft = candidateOf(model, t, input.steps);
    const plan = planRecipe(model, draft);
    if (plan.errors.length) throw new HttpError(422, 'invalid_recipe', plan.errors[0], { errors: plan.errors.slice(0, 10) });
    const compiled = compileRecipe(model, draft, { access: () => ({ where: '1=1', params: [] }), rowIdKey: rowIdKeyOf(draft) });
    const run = async (sql: string, params: unknown[] = []) => ({ rows: await deps.read(app, sql, params), changes: 0 });
    const present = (await deps.read(app, 'SELECT to_regclass(?) IS NOT NULL AS present', [`"${str(t.key).replace(/"/g, '""')}"`]))[0]?.present === true;
    return publishCounts(run, present ? str(t.key) : null, compiled, { liveDef: t, draftDef: draft });
}
