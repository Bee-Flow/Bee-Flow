/**
 * What one row of a model table is, and "Split into its own table": a group of columns that repeats
 * on every row (the customer on each order line) becomes a table of things of its own.
 *
 *   setModelGrain(app, id, input)       "one row per <fields>": the table's grain check (modelChecks.mts),
 *                                       which every refresh runs; answers how many rows of the live
 *                                       table repeat it now (null while the table was never filled)
 *   splitPreview(app, user, id, input)  before anything is made: the rows the new table gets, the repeats
 *                                       that collapse into them, the keys whose rows disagree (per
 *                                       column), the rows without a key (they go to the Unknown row),
 *                                       and up to five keys that disagree, unless a key column is
 *                                       personal: then counts only
 *   splitModelTable(app, id, input)     the new model table and, when asked, the original without the
 *                                       moved columns, in ONE save of the data model (the model store's
 *                                       validation, save gate and history); both queued for a refresh
 *
 * THE NEW TABLE reads the same source as the table it is split from: a copy of its steps (without a
 * sort, which orders a preview only), then one `entity` step (core/dataEngine/recipeSteps/entity.mts):
 * one row per business key, a rule for rows that disagree, an id derived from the key with the new
 * table's own secret (the same at every refresh and swap, also when a description changes at the
 * source), and one Unknown row for the rows without a key, so a total over the original never loses a
 * row. Its business key is a declared key (a unique index) and its grain. It starts with the owner
 * alone, like every new model table (modelAccess.mts).
 *
 * THE ORIGINAL keeps the business key column as it is. With `dropColumns` it gets a keep step
 * without the moved columns; when screens or other model tables use them the save answers 409
 * model_fields_in_use with the list, until the owner confirms (as every recipe save does).
 *
 * The counts are read as the owner (the routes are the owner's alone), read-only, over at most
 * STUDIO_QUERY_COUNT_ROWS rows of the original (`capped` says when there are more). Every name is
 * quoted and comes from the plan; every value is bound.
 */

import { createRequire } from 'node:module';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { compileRecipe, planRecipe, type Column } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { qi } from '../../core/dataEngine/recipeSteps/shared.mts';
import { lockedModelAccess } from './modelAccess.mts';
import { checkSql, checksWithGrain, grainOf, type Grain } from './modelChecks.mts';
import { assertWarehouse, candidateOf, freshKey, modelWithRecipe, queueRefresh, realModelDeps, saveOrThrow, type ModelApp, type ModelDeps } from './modelTables.mts';
import { personalFieldsOf } from './personalKeys.mts';
import { assertOwnerReads, countRows, OPEN } from './queryPreview.mts';
import { rowIdKeyOf } from './rawRows.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const { newTableId } = nodeRequire('../../core/dataEngine/dataModel/ids') as { newTableId: () => string };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

/** How many keys whose rows disagree a preview names. */
const EXAMPLES = 5;
const TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'richtext', 'select']);

export type SplitRule = 'newest' | 'first' | 'common';
export type SplitShape = { key: string[]; columns: string[]; rule: SplitRule; order?: string; unknown?: string };
export type SplitInput = SplitShape & { name: string; dropColumns?: boolean; confirm?: boolean };

function modelTableOr404(model: Obj | null, tableId: string): Obj {
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    return t;
}

// ── What one row is ─────────────────────────────────────────────────────────

/** The model with the grain of a model table set (or taken away with no fields); validated when it is saved. */
export function modelWithGrain(model: Obj | null, tableId: string, grain: { fields: string[]; label?: string | null }): Obj {
    const t = modelTableOr404(model, tableId);
    const fields = new Set((Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => str(f.key)));
    const bad = grain.fields.filter((f) => !fields.has(f));
    if (bad.length) throw new HttpError(422, 'invalid_grain', `What one row is must name fields of the table; ${bad.join(', ')} is not one.`);
    const next = { ...t, checks: checksWithGrain(t, grain) };
    if (!(next.checks as unknown[]).length) delete (next as Obj).checks;
    return { ...(model as Obj), tables: tablesOf(model).map((x) => (x.id === tableId ? next : x)) };
}

/** Rows of the live table that repeat its grain now; null when the table is not there yet. */
async function repeatsNow(app: ModelApp, model: Obj, table: Obj, deps: ModelDeps): Promise<number | null> {
    const c = (Array.isArray(table.checks) ? table.checks : []).find((x) => isObject(x) && x.kind === 'grain');
    if (!isObject(c)) return null;
    const q = checkSql(model, table, c, str(table.key));
    const rows = await deps.read(app, q.sql, q.params).catch(() => null);
    return rows ? Number(rows[0]?.n ?? 0) : null;
}

/** Say what one row of a model table is; every refresh then checks it (a block check: repeats hold the new rows). */
export async function setModelGrain(app: ModelApp, tableId: string, input: { fields: string[]; label?: string | null }, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string; grain: Grain | null; repeats: number | null }> {
    await assertWarehouse(app, deps);
    const model = modelWithGrain(await deps.getModel(app), tableId, input);
    await saveOrThrow(app, model, deps);
    const t = modelTableOr404(model, tableId);
    return { tableId, grain: grainOf(t), repeats: input.fields.length ? await repeatsNow(app, model, t, deps) : null };
}

// ── Split: the new table ────────────────────────────────────────────────────

/** The steps of a model table without its sorts (they order a preview only). */
function stepsWithoutSort(t: Obj): unknown[] {
    const steps = isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : [];
    return steps.filter((s) => !(isObject(s) && Object.hasOwn(s, 'sort')));
}

export function entityBody(s: SplitShape): Obj {
    return { key: [...s.key], columns: [...s.columns], rule: s.rule, ...(s.order ? { order: s.order } : {}), ...(s.unknown?.trim() ? { unknown: s.unknown.trim() } : {}) };
}

/**
 * The new table of things (not in the model yet): the original's steps, then the entity step; its
 * fields are the key and the columns; the key is declared (a unique index) and is its grain.
 */
export function entityTableOf(model: Obj, original: Obj, s: SplitShape & { name: string }, id: string = newTableId()): { table: Obj; errors: string[] } {
    const name = s.name.trim().slice(0, 120) || `${str(original.name, str(original.key))} things`;
    const base: Obj = { id, key: freshKey(model, name), name, layer: 'model', access: lockedModelAccess(), recipe: { steps: [], refresh: 'after_upstream' } };
    const table = { ...candidateOf(model, base, [...stepsWithoutSort(original), { entity: entityBody(s) }]), keys: [[...s.key]], checks: [{ kind: 'grain', fields: [...s.key], severity: 'block' }] };
    return { table, errors: planRecipe({ ...model, tables: [...tablesOf(model), table] }, table).errors };
}

/**
 * The model after a split: the new table, and with `dropColumns` the original with a keep step
 * without the moved columns (modelWithRecipe: refused with 409 model_fields_in_use while they are in
 * use, until `confirm`). Throws an HttpError for a split that cannot be made.
 */
export function modelWithSplit(model: Obj | null, tableId: string, input: SplitInput, def?: unknown): { model: Obj; tableId: string; originalChanged: boolean } {
    const t = modelTableOr404(model, tableId);
    const made = entityTableOf(model as Obj, t, input);
    if (made.errors.length) throw new HttpError(422, 'invalid_split', made.errors[0], { errors: made.errors.slice(0, 10) });
    let next: Obj = { ...(model as Obj), tables: [...tablesOf(model), made.table] };
    const moved = new Set(input.columns);
    const keptFields = (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => str(f.key));
    const dropping = input.dropColumns === true && keptFields.some((k) => moved.has(k));
    if (dropping) {
        const columns = (planRecipe(model, t).shape?.columns ?? []).map((c) => c.key).filter((k) => !moved.has(k));
        const steps = [...(isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : []), { keep: columns }];
        next = modelWithRecipe(next, tableId, { steps, keep: keptFields.filter((k) => !moved.has(k)), confirm: input.confirm === true }, def);
    }
    return { model: next, tableId: str(made.table.id), originalChanged: dropping };
}

/** Make the new table (and change the original when asked); both are written to the audit list and queued for a refresh. */
export async function splitModelTable(app: ModelApp, tableId: string, input: SplitInput, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string; jobId: string; originalJobId: string | null }> {
    await assertWarehouse(app, deps);
    const made = modelWithSplit(await deps.getModel(app), tableId, input, app.definition);
    await saveOrThrow(app, made.model, deps);
    const target = { type: 'studio_app' as const, id: app.id, orgId: app.organizationId ?? null };
    await deps.audit('studio_wh_model_created', target, userId, { tableId: made.tableId, from: tableId });
    const queued = await queueRefresh(app, made.tableId, 'created', deps);
    let originalJobId: string | null = null;
    if (made.originalChanged) {
        await deps.audit('studio_wh_model_recipe', target, userId, { tableId, steps: stepsWithoutSort(modelTableOr404(made.model, tableId)).length });
        originalJobId = (await queueRefresh(app, tableId, 'recipe', deps)).jobId;
    }
    return { tableId: made.tableId, jobId: queued.jobId, originalJobId };
}

// ── Split: the preview ──────────────────────────────────────────────────────

export type SplitPreview = {
    errors: string[];
    /** Rows of the original counted (at most the cap; `capped`: it has more). */
    rows: number;
    capped: boolean;
    cap: number;
    /** Rows the new table gets: one per key, and the Unknown row. */
    newRows: number;
    /** Rows that collapse into another row with the same key. */
    collapsed: number;
    /** Rows of the original without a key: they belong to the Unknown row. */
    unknownRows: number;
    /** Keys whose rows disagree on at least one column, and per column. */
    disagree: number;
    columns: Array<{ key: string; disagree: number }>;
    /** Up to five keys whose rows disagree (each the values of the key columns); null when a key column is personal. */
    examples: string[][] | null;
    examplesHidden: boolean;
    rule: SplitRule;
};

/**
 * The statement of a split's counts over the SQL of the original's rows (`src`, already bound): one
 * row with `rows`, `unknown`, `keys`, `keyed`, `disagree`, `d<i>` per column and, with `examples`,
 * up to five keys that disagree as a JSON list. Names inside are fixed aliases (k0…, c0…), so a
 * column called `n` or `d0` never meets them.
 */
export function splitPreviewSql(src: { sql: string; params: unknown[] }, s: SplitShape, types: (key: string) => string, o: { cap: number; examples: boolean }): { sql: string; params: unknown[] } {
    const keyRead = s.key.map((k, i) => (TEXT_TYPES.has(types(k)) ? `CASE WHEN btrim(${qi(k)}) = '' THEN NULL ELSE ${qi(k)} END AS "k${i}"` : `${qi(k)} AS "k${i}"`));
    const colRead = s.columns.map((c, i) => `CAST(${qi(c)} AS text) AS "c${i}"`);
    const ks = s.key.map((_k, i) => `"k${i}"`);
    const filled = ks.map((k) => `${k} IS NOT NULL`).join(' AND ');
    const ds = s.columns.map((_c, i) => `"d${i}"`);
    const any = ds.length ? ds.join(' OR ') : 'false';
    const lim = o.cap > 0 ? `SELECT * FROM "src" LIMIT ${Number(o.cap)}` : 'SELECT * FROM "src"';
    const groups = `SELECT ${[...ks, 'count(*) AS "n"', ...s.columns.map((_c, i) => `count(DISTINCT "c${i}") > 1 AS "d${i}"`)].join(', ')} FROM "k" WHERE ${filled} GROUP BY ${ks.join(', ')}`;
    const examples = o.examples ? `, (SELECT json_agg(json_build_array(${ks.join(', ')})) FROM (SELECT ${ks.join(', ')} FROM "g" WHERE ${any} ORDER BY ${ks.join(', ')} LIMIT ${EXAMPLES}) AS "x") AS "examples"` : '';
    const sql = `WITH "src" AS (${src.sql}), "lim" AS (${lim}), "k" AS (SELECT ${[...keyRead, ...colRead].join(', ')} FROM "lim"), "g" AS (${groups}) `
        + `SELECT (SELECT count(*) FROM "src") AS "rows", (SELECT count(*) FROM "k" WHERE NOT (${filled})) AS "unknown", count(*) AS "keys", COALESCE(sum("n"), 0) AS "keyed", `
        + `count(*) FILTER (WHERE ${any}) AS "disagree"${ds.map((d) => `, count(*) FILTER (WHERE ${d}) AS ${d}`).join('')}${examples} FROM "g"`;
    return { sql, params: [...src.params] };
}

function examplesOf(v: unknown): string[][] {
    const list = typeof v === 'string' ? JSON.parse(v) as unknown : v;
    return Array.isArray(list) ? list.filter(Array.isArray).map((k) => k.map((x) => (x === null ? '' : String(x)))) : [];
}

/** The rows of a model table a count reads: every column of its steps (without a sort), compiled as the owner reads them. */
export type SplitSource = { model: Obj; table: Obj; columns: Column[]; types: (key: string) => string; personal: Record<string, unknown>; src: { sql: string; params: unknown[] }; cap: number };

/**
 * The rows a split or a plan counts, read as the owner: every column of the model table's steps, so
 * a column it does not keep as a field can still move; at most the count cap (and one more, to tell
 * that there are more). Throws the table's 404; answers the plan's errors when the steps cannot run.
 */
export async function splitSourceOf(app: ModelApp, userId: string, tableId: string, deps: ModelDeps): Promise<SplitSource | { errors: string[] }> {
    const model = await deps.getModel(app);
    const t = modelTableOr404(model, tableId);
    const cap = countRows();
    const all = candidateOf(model as Obj, t, stepsWithoutSort(t));
    const plan = planRecipe(model, all);
    if (plan.errors.length) return { errors: plan.errors };
    assertOwnerReads(model as Obj, plan, all, app, userId);
    const types = (k: string): string => plan.output.find((c: Column) => c.key === k)?.type ?? 'text';
    const src = compileRecipe(model, all, { access: OPEN, rowIdKey: rowIdKeyOf(t), ...(cap > 0 ? { limit: cap + 1 } : {}) });
    return { model: model as Obj, table: t, columns: plan.output, types, personal: personalFieldsOf(model, all), src, cap };
}

/** The counts of one split over the rows of a SplitSource; nothing is saved. */
export async function splitCounts(app: ModelApp, s: SplitSource, input: SplitShape, deps: ModelDeps): Promise<SplitPreview> {
    const hidden = input.key.some((k) => Object.hasOwn(s.personal, k));
    const q = splitPreviewSql(s.src, input, s.types, { cap: s.cap, examples: !hidden });
    const r = (await deps.read(app, q.sql, q.params))[0] ?? {};
    const n = (k: string): number => Number(r[k] ?? 0);
    const keys = n('keys');
    const cap = s.cap;
    return {
        errors: [], rows: Math.min(n('rows'), cap > 0 ? cap : Infinity), capped: cap > 0 && n('rows') > cap, cap,
        newRows: keys + 1, collapsed: n('keyed') - keys, unknownRows: n('unknown'), disagree: n('disagree'),
        columns: input.columns.map((key, i) => ({ key, disagree: n(`d${i}`) })),
        examples: hidden ? null : examplesOf(r.examples), examplesHidden: hidden, rule: input.rule,
    };
}

/** What a split would make, counted before anything is made (see the header); nothing is saved. */
export async function splitPreview(app: ModelApp, userId: string, tableId: string, input: SplitShape, deps: ModelDeps = realModelDeps()): Promise<SplitPreview> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    const t = modelTableOr404(model, tableId);
    const none: SplitPreview = { errors: [], rows: 0, capped: false, cap: countRows(), newRows: 0, collapsed: 0, unknownRows: 0, disagree: 0, columns: [], examples: null, examplesHidden: false, rule: input.rule };
    const made = entityTableOf(model as Obj, t, { ...input, name: 'preview' }, 'tbl_preview');
    if (made.errors.length) return { ...none, errors: made.errors };
    const s = await splitSourceOf(app, userId, tableId, deps);
    if (!('src' in s)) return { ...none, errors: s.errors };
    return splitCounts(app, s, input, deps);
}
