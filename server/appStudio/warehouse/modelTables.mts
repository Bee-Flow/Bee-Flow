/**
 * What the model table routes do (routes/studioWarehouse.mts), apart from the HTTP; every
 * dependency injectable. All of it is the app owner's: a recipe reads raw tables.
 *
 *   modelTablesView(app)            the model tables with their steps, fields, access, rows and last refresh
 *   createModelTable(app, input)    a model table with only `from`: a raw table as it is, every field
 *                                   kept, refreshed after each load of it; queued for a first refresh
 *   setModelRecipe(app, id, input)  new steps (and the columns it keeps), queued for a refresh;
 *                                   `publish: true` (the owner saw compareModelRecipe's summary and
 *                                   confirmed) queues it as `published`: that refresh is never held
 *   (recipePublish.mts compareModelRecipe: what publishing draft steps changes, rows changed, new and gone)
 *   previewRecipe(app, input)       the rows a recipe gives up to a step, at most STUDIO_WH_INSPECT_ROWS,
 *                                   read as the owner in a read-only transaction; nothing is saved
 *   refreshModelNow(app, id)        a refresh asked for by hand: 202 with the queued run
 *   decideHeld(app, id, decision)   the owner lets rows a block check held through, or turns them down
 *   modelImpact / modelGraphView    what a change breaks downstream; the Map view's list (modelGraph.mts)
 *                                   (the reads too answer with the warehouse's off sentence while it is off)
 *
 * New steps that drop or rename a field that screens or other model tables use are refused with 409
 * model_fields_in_use and the impact list, until the owner confirms (`confirm: true`).
 *
 * Saving goes through the data model store (validation, the save gate, the history), so a model
 * table made here is the same as one made by any other path; a new one starts with the owner
 * (modelAccess.mts). Creating, changing the recipe and asking a refresh are written to the audit
 * list. The warehouse must be available to the organisation and the app's data on Postgres.
 */

import { createRequire } from 'node:module';
import { isModelTable, isRawTable, loadSources, nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { compileRecipe, fits, planRecipe, type Column } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { pivotMaxColumns } from '../../core/dataEngine/recipeSteps/pivot.mts';
import type { DataJobQueue, DataRun } from '../../stores/studioAppData/dataJobQueue.mts';
import { pgEngineRefusal } from '../engineGate.mts';
import { auditWarehouse } from './audit.mts';
import { lockedModelAccess } from './modelAccess.mts';
import { checkViewOf, freshnessOf, grainOf, type CheckView, type Freshness, type Grain } from './modelChecks.mts';
import { clockOf, inputsOf, type InputClock } from './modelClock.mts';
import { dataGraph, impactOf, type DataGraph, type ImpactChange, type ImpactItem } from './modelGraph.mts';
import { withProblem, refusalProblem, type RunProblem } from './runProblem.mts';
import { PUBLISHED_TRIGGER } from '../goLive/recipeReconcile.mts';
import { queryAiAvailability } from './queryAiSwitch.mts';
import { warehouseAvailability, type Availability } from './warehouseSwitch.mts';
import { rowIdKeyOf } from './rawRows.mts';
import { timeViewOf, type TimeView } from './modelHistory.mts';
import { nextTables } from './modelCatalogue.mts';
import { monthlyTables } from './monthParts.mts';
import { readSnapshot, saveOrThrow, type ModelSnapshot, type SaveResult } from './modelSave.mts';

export { saveOrThrow };

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { newTableId, newFieldId } = nodeRequire('../../core/dataEngine/dataModel/ids') as { newTableId: () => string; newFieldId: () => string };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

export type ModelApp = { id: string; userId: string; organizationId?: string | null; definition?: unknown };

export interface ModelDeps {
    getModel(app: ModelApp): Promise<Obj | null>;
    getSnapshot?(app: ModelApp): Promise<ModelSnapshot>;
    saveModel(app: ModelApp, model: Obj, expectedVersion?: number): Promise<SaveResult>;
    availability(orgId: string | null): Promise<Availability>;
    appEngine(appId: string): Promise<string | null>;
    serverEngine(): string;
    queue: Pick<DataJobQueue, 'enqueue' | 'listRuns'>;
    rowCounts(app: ModelApp): Promise<Record<string, number>>;
    /** A read-only statement in the app's schema (the preview kind of transaction). */
    read(app: ModelApp, sql: string, params: unknown[]): Promise<Obj[]>;
    /** Drop the rows a check held back (refreshRun.mts rejectHeld). */
    dropHeld(app: ModelApp, tableId: string): Promise<boolean>;
    audit: typeof auditWarehouse;
    /** Whether the assistant in the query editor is on for the organisation (queryAiSwitch.mts); the real switch without it. */
    queryAi?(orgId: string | null): Promise<boolean>;
    /** The age of the oldest waiting event of each push source (inbox.mts waitingAges); null or absent: not known. */
    waitingAges?(app: ModelApp, sourceIds: readonly string[]): Promise<Map<string, number> | null>;
}

/** Rows a preview shows a person (STUDIO_WH_INSPECT_ROWS, default 200; 0: as many as one statement of the app engine answers). */
export function previewRows(): number {
    return envInt('STUDIO_WH_INSPECT_ROWS', 200, { min: 0 });
}

// ── Views ───────────────────────────────────────────────────────────────────

export type StepView = { kind: string; body: unknown };
export type ModelTableView = {
    id: string; key: string; name: string; from: { id: string; name: string } | null;
    steps: StepView[]; refresh: string; fields: Array<{ key: string; name: string; type: string; link?: { table: string; on: string } }>;
    columns: Column[]; errors: string[]; rows: number | null;
    access: { roles: string[]; rowRules: string[]; rowFilters: Record<string, string> };
    lastRun: (DataRun & { problem: RunProblem | null }) | null;
    /** New rows a block check held back, waiting for the owner. */
    held: boolean;
    freshness: Freshness;
    checks: number;
    /** The checks a refresh runs, as they are set (definitions only, never a value of a row). */
    checkList: CheckView[];
    /** When the last refresh that ended well ended (ISO), or null. */
    refreshedAt: string | null;
    /** What one row is (its grain check): "one row per <fields>", or null when the table does not say. */
    grain: Grain | null;
    /** Stored per month (monthParts.mts), in how many month parts; null when stored plain. */
    storage?: { parts: number } | null;
} & TimeView;

/** Where a link of a model table points (modelLinks.mts): the table and its field. */
const linkOf = (f: Obj): { link?: { table: string; on: string } } => (f.type === 'relation' && isObject(f.relation) ? { link: { table: str(f.relation.table), on: str(f.relation.on) } } : {});

function stepsOf(t: Obj): StepView[] {
    const steps = isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : [];
    return steps.filter(isObject).map((s) => { const kind = Object.keys(s)[0] ?? ''; return { kind, body: s[kind] }; });
}

/** The rows a model table holds; null while it was never filled (no row, and no refresh that ended well). */
function rowsOf(counts: Record<string, number>, tableKey: string, lastRun: DataRun | null): number | null {
    const n = Object.hasOwn(counts, tableKey) ? counts[tableKey] : null;
    return n === 0 && lastRun?.status !== 'done' ? null : n;
}

type RunsOf = { last: DataRun | null; lastDone: DataRun | null; held: boolean };

function viewOf(model: Obj, t: Obj, counts: Record<string, number>, runs: RunsOf, clock: InputClock): ModelTableView {
    const lastRun = runs.last;
    const plan = planRecipe(model, t);
    const fromRef = stepsOf(t)[0]?.body;
    // Where it starts: a raw table, another model table or an app table.
    const raw = tablesOf(model).find((x) => x.id !== t.id && (x.id === fromRef || x.key === fromRef)) ?? null;
    const access = isObject(t.access) ? t.access : {};
    return {
        id: str(t.id), key: str(t.key), name: str(t.name, str(t.key)),
        from: raw ? { id: str(raw.id), name: str(raw.name, str(raw.key)) } : null,
        steps: stepsOf(t), refresh: str(isObject(t.recipe) ? t.recipe.refresh : '', 'manual'),
        fields: (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => ({ key: str(f.key), name: str(f.name, str(f.key)), type: str(f.type, 'text'), ...linkOf(f) })),
        columns: plan.shape?.columns ?? [], errors: plan.errors,
        rows: rowsOf(counts, str(t.key), lastRun),
        access: {
            roles: isObject(access.roles) ? Object.keys(access.roles) : [],
            rowRules: isObject(access.rowFilters) ? Object.keys(access.rowFilters) : [],
            // The owner's own rules, so a change in the panel starts from them and never drops one unseen.
            rowFilters: isObject(access.rowFilters) ? Object.fromEntries(Object.entries(access.rowFilters).filter(([, f]) => typeof f === 'string')) as Record<string, string> : {},
        },
        lastRun: lastRun ? withProblem(lastRun) : null,
        grain: grainOf(t), ...timeViewOf(t),
        ...healthOf(t, runs, inputsOf(model, t, clock)),
    };
}

/** Whether new rows wait for the owner, how fresh the table is, and how many checks a refresh runs. */
function healthOf(t: Obj, runs: RunsOf, inputs: { lag: number | null; changedAt: number | null }): Pick<ModelTableView, 'held' | 'freshness' | 'checks' | 'checkList' | 'refreshedAt'> {
    const lastDone = runs.lastDone;
    const freshness = freshnessOf(t, lastDone?.endedAt ?? null, Date.now(), inputs.lag, { changedAt: inputs.changedAt, refreshStartedAt: lastDone?.startedAt ?? null });
    const checkList = Array.isArray(t.checks) ? t.checks.filter(isObject).map(checkViewOf) : [];
    return { held: runs.held, freshness, checks: checkList.length, checkList, refreshedAt: lastDone?.endedAt ?? null };
}

export async function modelTablesView(app: ModelApp, deps: ModelDeps = realModelDeps()): Promise<{ version?: number; tables: ModelTableView[]; rawTables: Array<{ id: string; name: string; fields: Array<{ key: string; name: string; type: string }> }>; roles: Array<{ key: string; name: string }>; queryAi: boolean; pivotMax: number }> {
    await assertWarehouse(app, deps);
    const [{ model, version }, counts, runs, next, queryAi, loads, monthly] = await Promise.all([readSnapshot(app, deps), deps.rowCounts(app), deps.queue.listRuns(app.id, { kind: 'refresh', limit: 200 }), nextTables(app, deps), (deps.queryAi ?? (async (orgId) => (await queryAiAvailability(orgId)).ok))(app.organizationId ?? null), deps.queue.listRuns(app.id, { kind: 'load', limit: 200 }), monthlyTables((sql, params) => deps.read(app, sql, params))]);
    const pushIds = loadSources(model).filter((c) => c.kind === 'push').map((c) => str(c.id));
    const waiting = pushIds.length && deps.waitingAges ? await deps.waitingAges(app, pushIds) : null;
    const clock = clockOf(model as Obj, loads, waiting);
    const runsOf = (id: string): RunsOf => {
        const mine = runs.filter((r) => r.tableId === id);
        const last = mine[0] ?? null;
        return { last, lastDone: mine.find((r) => r.status === 'done') ?? null, held: last?.errorCode === 'check_held' && next.has(nextTableName(id)) };
    };
    return {
        version, queryAi, pivotMax: pivotMaxColumns(),
        tables: tablesOf(model).filter(isModelTable).map((t) => ({ ...viewOf(model as Obj, t, counts, runsOf(str(t.id)), clock), storage: monthly.has(str(t.key)) ? { parts: monthly.get(str(t.key)) as number } : null })),
        rawTables: tablesOf(model).filter(isRawTable).map((t) => ({
            id: str(t.id), name: str(t.name, str(t.key)),
            // The columns of a raw table, so a join or a union can be set up on the screen.
            fields: (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => ({ key: str(f.key), name: str(f.name, str(f.key)), type: str(f.type, 'text') })),
        })),
        // The app roles the owner can give access to (never the role of public visitors).
        roles: (isObject(model) && Array.isArray(model.roles) ? model.roles.filter(isObject) : [])
            .filter((r) => typeof r.key === 'string' && r.key !== 'public').map((r) => ({ key: str(r.key), name: str(r.name, str(r.key)) })),
    };
}

// ── Changes ─────────────────────────────────────────────────────────────────

function refused(code: string, message: string): Error {
    const problem = refusalProblem(code);
    return new HttpError(409, code, message, problem ? { problem } : undefined);
}

/** Model tables are warehouse work: the warehouse available to the organisation, the app's data on Postgres. */
export async function assertWarehouse(app: ModelApp, deps: ModelDeps): Promise<void> {
    const avail = await deps.availability(app.organizationId ?? null);
    if (!avail.ok) throw refused(avail.code, avail.message);
    const refusal = pgEngineRefusal(await deps.appEngine(app.id), deps.serverEngine());
    if (refusal) throw refused(refusal.code, refusal.message);
}

/** A key for a new table from its name, not yet a key of the model. */
export function freshKey(model: Obj, name: string): string {
    const base = (name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'model');
    const start = /^[a-z]/.test(base) ? base : `m_${base}`;
    const taken = new Set(tablesOf(model).map((t) => str(t.key)));
    let key = start; let n = 2;
    while (taken.has(key)) key = `${start}_${n++}`;
    return key;
}

export async function queueRefresh(app: ModelApp, tableId: string, trigger: string, deps: ModelDeps): Promise<{ jobId: string; existing: boolean }> {
    return deps.queue.enqueue({ appId: app.id, orgId: app.organizationId ?? null, tableId, kind: 'refresh', lane: 'write', trigger });
}

/**
 * The model with one more model table made from a raw table: its steps are `from` and, when given,
 * the steps after it (validated like any recipe); every column of the recipe is kept; the access is
 * the owner's alone (modelAccess.mts), whoever makes it. Throws an HttpError for a raw table that is
 * not there or steps that cannot run.
 */
export function modelWithNewTable(model: Obj | null, input: { from: string; name?: string; steps?: unknown[] }): { model: Obj; tableId: string; rawId: string } {
    const raw = tablesOf(model).find((t) => isRawTable(t) && t.id === input.from);
    if (!model || !raw) throw new HttpError(404, 'table_not_found', 'This app has no raw table with that id.');
    const name = (typeof input.name === 'string' && input.name.trim() ? input.name.trim() : str(raw.name, str(raw.key)).replace(/\s*\(raw\)\s*$/i, '')).slice(0, 120);
    const id = newTableId();
    const fields = (Array.isArray(raw.fields) ? raw.fields.filter(isObject) : []).map((f) => ({ id: newFieldId(), key: str(f.key), name: str(f.name, str(f.key)), type: str(f.type, 'text') }));
    let table: Obj = { id, key: freshKey(model, name), name, layer: 'model', access: lockedModelAccess(), recipe: { steps: [{ from: str(raw.id) }], refresh: 'after_upstream' }, fields };
    if (input.steps) {
        const next = candidateOf(model, table, input.steps);
        const plan = planRecipe(model, next);
        if (plan.errors.length) throw new HttpError(422, 'invalid_recipe', plan.errors[0], { errors: plan.errors.slice(0, 10) });
        table = next;
    }
    return { model: { ...model, tables: [...tablesOf(model), table] }, tableId: id, rawId: str(raw.id) };
}

/** What follows a saved new model table: the audit line and the queued first refresh. */
export async function afterTableCreated(app: ModelApp, made: { tableId: string; rawId: string }, userId: string, deps: ModelDeps): Promise<{ tableId: string; jobId: string }> {
    const target = { type: 'studio_app' as const, id: app.id, orgId: app.organizationId ?? null };
    await deps.audit('studio_wh_model_created', target, userId, { tableId: made.tableId, from: made.rawId });
    const queued = await queueRefresh(app, made.tableId, 'created', deps);
    return { tableId: made.tableId, jobId: queued.jobId };
}

/** A model table with only `from` (the header); answers its id and the queued first refresh. */
export async function createModelTable(app: ModelApp, input: { from: string; name?: string }, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string; jobId: string }> {
    await assertWarehouse(app, deps);
    const made = modelWithNewTable(await deps.getModel(app), input);
    await saveOrThrow(app, made.model, deps);
    return afterTableCreated(app, made, userId, deps);
}

/** The model with new steps (and the columns they keep) for a model table, validated; an HttpError says what is wrong. */
export function modelWithRecipe(model: Obj | null, tableId: string, input: { steps: unknown[]; keep?: string[]; confirm?: boolean }, def?: unknown): Obj {
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const next = candidateOf(model, t, input.steps, input.keep);
    const plan = planRecipe(model, next);
    if (plan.errors.length) throw new HttpError(422, 'invalid_recipe', plan.errors[0], { errors: plan.errors.slice(0, 10) });
    // One rule for the editor and the assistant: a save that drops or renames a field in use waits for a confirmation.
    const impact = input.confirm === true ? [] : droppedFieldsImpact(model, def, t, next);
    if (impact.length) throw new HttpError(409, 'model_fields_in_use', 'These steps drop or rename fields that other parts of the app use. Confirm to save them anyway.', { impact: impact.slice(0, 50) });
    return { ...model, tables: tablesOf(model).map((x) => (x.id === tableId ? next : x)) };
}

/** What follows a saved recipe: the audit line and the queued refresh. */
export async function afterRecipeSaved(app: ModelApp, tableId: string, saved: { steps: number; published?: boolean }, userId: string, deps: ModelDeps): Promise<{ tableId: string; jobId: string }> {
    const { steps, published = false } = saved;
    await deps.audit('studio_wh_model_recipe', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId, steps, ...(published ? { published: true } : {}) });
    const queued = await queueRefresh(app, tableId, published ? PUBLISHED_TRIGGER : 'recipe', deps);
    return { tableId, jobId: queued.jobId };
}

/** The table a recipe would make: its steps, and as fields the columns it keeps (all of them without `keep`). */
export function candidateOf(model: Obj, base: Obj, steps: unknown[], keep?: readonly string[]): Obj {
    const probe = { ...base, recipe: { ...(isObject(base.recipe) ? base.recipe : {}), steps }, fields: [] };
    const columns = planRecipe(model, { ...probe, fields: [{ key: '__probe__', type: 'text' }] }).shape?.columns ?? [];
    const old = Array.isArray(base.fields) ? base.fields.filter(isObject) : [];
    const chosen = keep ? columns.filter((c) => keep.includes(c.key)) : columns;
    const fields = chosen.map((c) => {
        const was = old.find((f) => f.key === c.key);
        // A link keeps its field while its column stays a text or number (queryCompilerRecipe.mts fits).
        return was && (was.type === (c.type === 'any' ? 'text' : c.type) || (was.type === 'relation' && fits('relation', c.type))) ? was : { id: was ? str(was.id) : newFieldId(), key: c.key, name: was ? str(was.name, c.key) : c.key, type: c.type === 'any' ? 'text' : c.type };
    });
    return { ...probe, fields };
}

/** What dropping or renaming the fields of `t` that `next` no longer has breaks (screens, other model tables). */
function droppedFieldsImpact(model: Obj, def: unknown, t: Obj, next: Obj): ImpactItem[] {
    const keys = new Set((next.fields as Obj[]).map((f) => str(f.key)));
    const dropped = (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => str(f.key)).filter((k) => !keys.has(k));
    const seen = new Set<string>();
    return dropped.flatMap((field) => impactOf(model, def, { tableId: str(t.id), field })).filter((i) => {
        const id = i.kind === 'screen' ? `s:${i.screenId}` : i.kind === 'model_table' ? `m:${i.tableId}` : i.kind === 'measure' ? `ms:${i.key}` : `r:${i.text}`;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
    });
}

/** What new steps would break in the app (screens, other model tables); empty when they break nothing or cannot be planned. */
export function recipeImpact(model: Obj | null, tableId: string, input: { steps: unknown[]; keep?: string[] }, def: unknown): ImpactItem[] {
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) return [];
    const next = candidateOf(model, t, input.steps, input.keep);
    return planRecipe(model, next).errors.length ? [] : droppedFieldsImpact(model, def, t, next);
}

export async function setModelRecipe(app: ModelApp, tableId: string, input: { steps: unknown[]; keep?: string[]; confirm?: boolean; publish?: boolean; expectedVersion?: number }, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string; jobId: string }> {
    await assertWarehouse(app, deps);
    const { model, version } = await readSnapshot(app, deps, input.expectedVersion);
    await saveOrThrow(app, modelWithRecipe(model, tableId, input, app.definition), deps, version);
    return afterRecipeSaved(app, tableId, { steps: input.steps.length, published: input.publish === true }, userId, deps);
}

/** A refresh asked for by hand (202 with the queued run, or the one already waiting). */
export async function refreshModelNow(app: ModelApp, tableId: string, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ jobId: string; existing: boolean }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    if (!tablesOf(model).some((x) => x.id === tableId && isModelTable(x))) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const queued = await queueRefresh(app, tableId, 'manual', deps);
    if (!queued.existing) await deps.audit('studio_wh_refresh_queued', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId, jobId: queued.jobId, trigger: 'manual' });
    return queued;
}

/** The owner lets held rows through (a job that swaps them in) or turns them down (the rows go); audited. */
export async function decideHeld(app: ModelApp, tableId: string, decision: 'approve' | 'reject', userId: string, deps: ModelDeps = realModelDeps()): Promise<{ decision: string; jobId: string | null }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    if (!tablesOf(model).some((x) => x.id === tableId && isModelTable(x))) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const runs = (await deps.queue.listRuns(app.id, { kind: 'refresh', limit: 200 })).filter((r) => r.tableId === tableId);
    if (runs.some((r) => r.status === 'queued' || r.status === 'running')) throw refused('refresh_busy', 'A refresh of this table is queued or running; decide once it is done.');
    if (runs[0]?.errorCode !== 'check_held' || !(await nextTables(app, deps)).has(nextTableName(tableId))) throw refused('held_gone', 'There are no held rows to decide on.');
    const target = { type: 'studio_app' as const, id: app.id, orgId: app.organizationId ?? null };
    let jobId: string | null = null;
    if (decision === 'approve') jobId = (await queueRefresh(app, tableId, 'approved', deps)).jobId;
    else await deps.dropHeld(app, tableId);
    await deps.audit('studio_wh_model_held', target, userId, { tableId, decision, ...(jobId ? { jobId } : {}) });
    return { decision, jobId };
}

/** What a change of a table or field breaks downstream (the panel shows it before the change). */
export async function modelImpact(app: ModelApp, change: ImpactChange, deps: ModelDeps = realModelDeps()): Promise<{ impact: ImpactItem[] }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    if (!tablesOf(model).some((x) => x.id === change.tableId)) throw new HttpError(404, 'table_not_found', 'This app has no table with that id.');
    return { impact: impactOf(model, app.definition, change) };
}

/** The Tables view's graph of the app's data: sources, tables with their rows, what reads and links what, and the screens on them. */
export async function modelGraphView(app: ModelApp, deps: ModelDeps = realModelDeps()): Promise<DataGraph> {
    await assertWarehouse(app, deps);
    const [model, counts] = await Promise.all([deps.getModel(app), deps.rowCounts(app)]);
    return dataGraph(model, app.definition, counts);
}

/**
 * The rows of a recipe up to step `upTo` (all steps without it), read as the owner: the columns with
 * their lineage, at most STUDIO_WH_INSPECT_ROWS rows, and the sentences of what is wrong (then no rows).
 */
export async function previewRecipe(app: ModelApp, input: { tableId?: string; steps: unknown[]; upTo?: number }, deps: ModelDeps = realModelDeps()): Promise<{ columns: Column[]; rows: Obj[]; errors: string[]; truncated: boolean }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    if (!model) throw new HttpError(404, 'table_not_found', 'This app has no data model.');
    const base = input.tableId ? tablesOf(model).find((x) => x.id === input.tableId && isModelTable(x)) : { id: 'tbl_preview', key: 'preview', layer: 'model' };
    if (!base) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const upTo = Number.isInteger(input.upTo) ? Math.max(0, Math.min(input.steps.length - 1, input.upTo as number)) : input.steps.length - 1;
    const candidate = candidateOf(model, base, input.steps.slice(0, upTo + 1));
    const plan = planRecipe(model, candidate);
    if (plan.errors.length) return { columns: plan.shape?.columns ?? [], rows: [], errors: plan.errors, truncated: false };
    const limit = previewRows();
    // A preview shows the rows in the order of the last sort step; a refresh stores no order.
    const compiled = compileRecipe(model, candidate, { access: () => ({ where: '1=1', params: [] }), rowIdKey: rowIdKeyOf(candidate), ordered: true, ...(limit > 0 ? { limit: limit + 1 } : {}) });
    const rows = await deps.read(app, compiled.sql, compiled.params);
    return { columns: plan.output, rows: limit > 0 ? rows.slice(0, limit) : rows, errors: [], truncated: limit > 0 && rows.length > limit };
}

export function realModelDeps(): ModelDeps {
    const dataStore = () => nodeRequire('../../stores/studioAppDataStore') as {
        getDataModel: (a: string, o: string) => Promise<{ model?: Obj; modelVersion?: number } | null>;
        saveDataModel: (a: string, o: string, m: Obj, opts?: Obj) => Promise<SaveResult>;
        getRowCounts: (a: string, o: string) => Promise<Record<string, number>>;
    };
    const getSnapshot = async (app: ModelApp) => {
        const row = await dataStore().getDataModel(app.id, app.userId);
        return { model: row?.model ?? null, version: row?.modelVersion };
    };
    return {
        getSnapshot,
        getModel: async (app) => (await getSnapshot(app)).model,
        saveModel: (app, model, expectedVersion) => dataStore().saveDataModel(app.id, app.userId, model, { expectedVersion, convertTypes: true, onUnconvertible: 'refuse' }),
        availability: (orgId) => warehouseAvailability(orgId),
        appEngine: async (appId) => ((await (nodeRequire('../../core/dataEngine/studioPgMigrationIo.mts') as { readEngineState: (id: string) => Promise<{ engine?: string } | null> }).readEngineState(appId))?.engine ?? null),
        serverEngine: () => (nodeRequire('../../utils/engineFlag') as { getDialect(): string }).getDialect(),
        queue: (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue(),
        rowCounts: (app) => dataStore().getRowCounts(app.id, app.userId),
        read: async (app, sql, params) => (await (nodeRequire('../../stores/studioAppDbStore') as { query: (o: string, a: string, s: string, p: unknown[], opts: { kind: string }) => Promise<{ rows: Obj[] }> }).query(app.userId, app.id, sql, params, { kind: 'preview' })).rows,
        dropHeld: (app, tableId) => (nodeRequire('./refreshRun.mts') as typeof import('./refreshRun.mts')).rejectHeld(app, tableId),
        audit: auditWarehouse,
        waitingAges: (app, sourceIds) => (nodeRequire('./inbox.mts') as typeof import('./inbox.mts')).waitingAges(app, sourceIds),
    };
}
