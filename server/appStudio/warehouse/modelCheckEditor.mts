/**
 * The owner edits one check on the published model at a time. The grain is managed separately.
 * Reviews run the same check as the refresh, over the current rows, and return a count only.
 */
import { createRequire } from 'node:module';
import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { checksErrors, checkSql } from './modelChecks.mts';
import { readSnapshot, saveOrThrow } from './modelSave.mts';
import { assertWarehouse, realModelDeps, type ModelApp, type ModelDeps } from './modelTables.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as typeof import('../../core/http/errors.js');
type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value);
export type CheckInput = {
    action: 'review' | 'add' | 'edit' | 'remove';
    index?: number;
    check?: Obj;
    expectedVersion: number;
};

function invalid() {
    return new HttpError(422, 'invalid_check', 'Choose a rule and a valid column or range for this model table.');
}

function newCheck(check?: Obj): Obj {
    if (!check || check.kind === 'grain') throw invalid();
    if (typeof check.min === 'number' && typeof check.max === 'number' && check.min > check.max) throw invalid();
    return check;
}

function checksAfter(table: Obj, input: CheckInput) {
    const { action, check, index } = input;
    const checks: Obj[] = Array.isArray(table.checks) ? table.checks.filter(isObject) : [];
    const editing = action === 'remove' || action === 'edit' || (action === 'review' && index !== undefined);
    const old = index === undefined ? undefined : checks[index];
    if (editing && (!old || old.kind === 'grain')) throw invalid();
    if (action === 'remove' && old) return { change: old, checks: checks.filter((_, i) => i !== index) };
    const change = newCheck(check);
    return { change, checks: editing ? checks.map((c, i) => i === index ? change : c) : [...checks, change] };
}

function checkedModel(model: Obj | null, tableId: string, input: CheckInput) {
    const tables: Obj[] = Array.isArray(model?.tables) ? model.tables.filter(isObject) : [];
    const table = tables.find((t) => t.id === tableId && isModelTable(t));
    if (!table || !model) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const { change, checks } = checksAfter(table, input);
    const next = { ...table, checks };
    if (checksErrors(model, next, 'table').length) throw invalid();
    return { change, table, model: { ...model, tables: tables.map((t) => t.id === tableId ? next : t) } };
}

async function testCheck(app: ModelApp, next: ReturnType<typeof checkedModel>, deps: ModelDeps) {
    const q = checkSql(next.model, next.table, next.change, String(next.table.key));
    const rows = await deps.read(app, q.sql, q.params).catch(() => null);
    if (rows?.[0]?.n == null) throw new HttpError(422, 'check_unavailable', 'Check the rule or refresh the table before testing it.');
    return { failures: Number(rows[0].n), saved: false };
}

export async function editModelCheck(app: ModelApp, tableId: string, input: CheckInput, deps: ModelDeps = realModelDeps()) {
    await assertWarehouse(app, deps);
    const { model, version } = await readSnapshot(app, deps, input.expectedVersion);
    const next = checkedModel(model, tableId, input);
    if (input.action === 'review') return testCheck(app, next, deps);
    await saveOrThrow(app, next.model, deps, version);
    const { kind, severity } = next.change;
    await deps.audit('studio_wh_model_check', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null },
        app.userId, { tableId, action: input.action, kind, severity });
    return { saved: true };
}
