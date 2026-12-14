/**
 * The recipe compiler: the recipe of a model table (`table.recipe`, recipeSteps/types.mts says the
 * language) as one SELECT over the app's own tables, and the plan of it without SQL: the shape after
 * every step, the lineage of every output column, and the sentences of what is wrong.
 *
 *   planRecipe(model, table)            pure: what the validator asks when a model is saved
 *   compileRecipe(model, table, opts)   the SELECT a refresh fills the next table with (in slices of
 *                                       the first table's ids: `opts.slice`), and a preview reads;
 *                                       `guards`: the counts a refresh checks first (a join's "1" side)
 *   recipeRoots(model, table)           the tables under a chain of model tables, and whether every row
 *                                       is still a row of one of them (then its id is that row's)
 *   recipeCycle(model, table)           the model tables a recipe reads back to itself, or null
 *   compileStepEffect(model, table, i)  the counts of what step i does before it is chosen (a merge's
 *                                       four outcomes, the cells a retype cannot read)
 *
 * The SQL is one statement with one CTE per step. Before writing it the compiler reads only the
 * columns the output and the steps use, and moves a filter on an unchanged column of the first table
 * into the first read (recipeSteps/compilePlan.mts). A sort orders a preview (`ordered`), never the
 * stored table.
 *
 * THE GUARANTEES (each has a test with hostile names and values, queryCompilerRecipe.test.js):
 *   - a name reaches SQL only when the model holds it (a table, a field, a column a step made), and
 *     always quoted; a recipe text never reaches SQL as text
 *   - a value is always bound; an expression is built only from its parsed tree (exprTree.mts)
 *   - a recipe reads only tables of the same model: its raw tables, its other model tables (never
 *     itself, never in a circle), and its app tables with their own storage; never a linked table, a
 *     table of another app or organisation, or a system table; the statement has no schema name, so
 *     it runs in the app's schema that withAppTx sets (`search_path = "app_<id>", pg_temp`)
 *   - every table it reads carries its own access predicate for the reader (`opts.access`): a refresh
 *     reads as the owner, a preview as the person who asks
 *   - the output is the model table's declared fields, each cast to its column type
 *
 * LAYER: core/, pure.
 */

import { createRequire } from 'node:module';

import { MODEL_MATERIALIZE, MODEL_REFRESH, isLayerTable, isModelTable } from './dataModel/warehouseWords.mts';
import { compilePlan } from './recipeSteps/compilePlan.mts';
import { stepKind } from './recipeSteps/index.mts';
import { CARRIED_COLUMNS, haveOf, isObject, qi, type Obj } from './recipeSteps/shared.mts';
import { orderBySql } from './recipeSteps/sort.mts';
import type { Column, CompileContext, InputRef, ModelTableRef, Shape, StepContext, StepEffectSql, StepGuard } from './recipeSteps/types.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { pgType } = nodeRequire('./dataModel/ddl') as { pgType: (f: unknown) => string };

export type { Column, Shape } from './recipeSteps/types.mts';

/** `summary: true` marks a summary table of another model table (measures/summaryTables.mts). */
const RECIPE_KEYS: readonly string[] = Object.freeze(['steps', 'materialize', 'refresh', 'summary']);

/** The most steps one recipe has (STUDIO_QUERY_MAX_STEPS, default 100; 0: no limit). */
export function maxRecipeSteps(): number {
    return envInt('STUDIO_QUERY_MAX_STEPS', 100, { min: 0 });
}

const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);

/** Whether a recipe may read `t`: a raw or model table, or an app table with its own storage. */
function readable(t: Obj): boolean {
    if (typeof t.id !== 'string' || typeof t.key !== 'string') return false;
    if (t.source !== undefined && t.source !== null) return false;
    return !isLayerTable(t) || t.layer === 'raw' || t.layer === 'model';
}

/** The tables of THIS model a recipe of `self` may read, by id and by key. */
function inputResolver(model: unknown, self: unknown): (ref: unknown) => ModelTableRef | null {
    const selfId = isObject(self) ? self.id : undefined;
    const tables = tablesOf(model).filter((t) => readable(t) && t.id !== selfId);
    return (ref) => {
        if (typeof ref !== 'string' || !ref) return null;
        const t = tables.find((x) => x.id === ref || x.key === ref);
        return t ? (t as unknown as ModelTableRef) : null;
    };
}

function contextOf(model: unknown, self: unknown, where: string): StepContext {
    const inputTable = inputResolver(model, self);
    return { inputTable, rawTable: inputTable, where };
}

/** One step as its kind and body: an object with exactly one key. */
function stepParts(step: unknown): { kind: string; body: unknown } | null {
    if (!isObject(step)) return null;
    const keys = Object.keys(step);
    return keys.length === 1 ? { kind: keys[0], body: step[keys[0]] } : null;
}

/** Whether a column of `type` may fill a field of `fieldType` (a link holds a text or number key). */
export function fits(fieldType: unknown, type: string): boolean {
    if (type === 'any') return true;
    if (fieldType === 'relation') return type === 'text' || type === 'number';
    const family = (t: string): string => (t === 'richtext' || t === 'select' ? 'text' : t === 'datetime' ? 'date' : t);
    return family(String(fieldType)) === family(type);
}

export type RecipePlan = {
    errors: string[];
    /** The shape after the last step (null when a step is wrong). */
    shape: Shape | null;
    /** The model table's fields, each with the lineage of the column that fills it. */
    output: Column[];
    /** The shape after each step, in order (empty when a step is wrong): what every step made, also a column a later step drops. */
    shapes: Shape[];
};

function recipeKeyErrors(recipe: Obj, where: string): string[] {
    const out: string[] = [];
    const extra = Object.keys(recipe).filter((k) => !RECIPE_KEYS.includes(k));
    if (extra.length) out.push(`${where} has unknown keys: ${extra.join(', ')}`);
    if (recipe.materialize !== undefined && !MODEL_MATERIALIZE.includes(String(recipe.materialize))) out.push(`${where}.materialize must be one of ${MODEL_MATERIALIZE.join(', ')}`);
    if (recipe.refresh !== undefined && !MODEL_REFRESH.includes(String(recipe.refresh))) out.push(`${where}.refresh must be one of ${MODEL_REFRESH.join(', ')}`);
    if (recipe.summary !== undefined && typeof recipe.summary !== 'boolean') out.push(`${where}.summary is true for a summary of another model table, or left out`);
    const max = maxRecipeSteps();
    const steps = recipe.steps;
    if (!Array.isArray(steps) || !steps.length) out.push(`${where}.steps must list the steps of the recipe, starting with { "from": "<table>" }`);
    else if (max > 0 && steps.length > max) out.push(`${where}.steps has ${steps.length} steps; this installation allows ${max} (STUDIO_QUERY_MAX_STEPS)`);
    return out;
}

function outputOf(table: Obj, shape: Shape, where: string): { output: Column[]; errors: string[] } {
    const errors: string[] = [];
    const output: Column[] = [];
    const fields = Array.isArray(table.fields) ? table.fields.filter(isObject) : [];
    if (!fields.length) errors.push(`${where} has no fields: name the columns of the recipe it keeps`);
    for (const f of fields) {
        const col = shape.columns.find((c) => c.key === f.key);
        if (!col) errors.push(`${where}: the field "${String(f.key)}" is no column of its recipe`);
        else if (!fits(f.type, col.type)) errors.push(`${where}: the field "${String(f.key)}" is ${String(f.type)}, its recipe column is ${col.type}`);
        else output.push({ ...col, type: col.type === 'any' ? (String(f.type) as Column['type']) : col.type });
    }
    return { output, errors };
}

/** The plan of a model table's recipe (see the header); `where` names the table in a sentence. */
export function planRecipe(model: unknown, table: unknown, where = 'table'): RecipePlan {
    const empty = (errors: string[]): RecipePlan => ({ errors, shape: null, output: [], shapes: [] });
    if (!isObject(table) || !isObject(table.recipe)) return empty([`${where}.recipe must be { steps: [ … ] }`]);
    const errors = recipeKeyErrors(table.recipe, `${where}.recipe`);
    if (errors.length) return empty(errors);
    let shape: Shape | null = null;
    const shapes: Shape[] = [];
    const steps = table.recipe.steps as unknown[];
    for (let i = 0; i < steps.length; i++) {
        const parts = stepParts(steps[i]);
        const kind = parts ? stepKind(parts.kind) : null;
        const ctx = contextOf(model, table, `${where}.recipe.steps[${i}]`);
        if (!parts || !kind) return empty([`${ctx.where} must be one step: an object with one key, the kind of step`]);
        if (i === 0 && parts.kind !== 'from') return empty([`${ctx.where} must be { "from": "<table>" }: a recipe starts from a table`]);
        const stepErrors = kind.check(parts.body, shape, ctx);
        if (stepErrors.length) return empty(stepErrors);
        shape = kind.lineage(parts.body, shape, ctx);
        shapes.push(shape);
    }
    const out = outputOf(table, shape as Shape, where);
    return { errors: out.errors, shape, output: out.output, shapes };
}

// ── The chain of model tables ────────────────────────────────────────────────

/** The model table of a model by id. */
const modelTableOf = (model: unknown, id: string): Obj | null => tablesOf(model).find((t) => t.id === id && isModelTable(t)) ?? null;

/** The model tables a recipe reads, straight (by id). */
export function modelInputsOf(model: unknown, table: unknown): string[] {
    return (planRecipe(model, table).shape?.inputs ?? []).filter((id) => !!modelTableOf(model, id));
}

/**
 * The model tables a recipe reads back to itself (a circle), as their keys from the table round to
 * it again, or null when there is none.
 */
export function recipeCycle(model: unknown, table: Obj): string[] | null {
    const path: Obj[] = [];
    const walk = (t: Obj, seen: Set<unknown>): string[] | null => {
        for (const id of modelInputsOf(model, t)) {
            const next = modelTableOf(model, id) as Obj;
            if (id === table.id) return [...path, t, table].map((x) => String(x.key));
            if (seen.has(id)) continue;
            seen.add(id);
            path.push(t);
            const found = walk(next, seen);
            path.pop();
            if (found) return found;
        }
        return null;
    };
    return walk(table, new Set([table.id]));
}

export type RecipeRoots = {
    /** The tables under the chain (never a model table). */
    inputs: string[];
    /** Every row is a row of one root table, its id that row's (erasing a key reaches it by id). */
    keepsIds: boolean;
    /** Per output column, the root columns it reads. */
    reads: Map<string, InputRef[]>;
    /** The root columns that decide which rows exist (a filter, a join key, a de-duplication), through every model table under it. */
    rowReads: InputRef[];
};

/** The roots of a model table's recipe through any chain of model tables (cycles stop the walk). */
export function recipeRoots(model: unknown, table: unknown, seen: Set<unknown> = new Set()): RecipeRoots {
    const plan = planRecipe(model, table);
    const shape = plan.shape;
    const id = isObject(table) ? table.id : null;
    if (!shape || seen.has(id)) return { inputs: [], keepsIds: false, reads: new Map(), rowReads: [] };
    const below = new Map<string, RecipeRoots>();
    for (const input of shape.inputs) {
        const t = modelTableOf(model, input);
        if (t) below.set(input, recipeRoots(model, t, new Set([...seen, id])));
    }
    const expand = (r: InputRef): InputRef[] => (below.has(r.table) ? (below.get(r.table) as RecipeRoots).reads.get(r.field) ?? [] : [r]);
    const reads = new Map(plan.output.map((c) => [c.key, dedupe(c.reads.flatMap(expand))]));
    const inputs = [...new Set(shape.inputs.flatMap((i) => (below.has(i) ? (below.get(i) as RecipeRoots).inputs : [i])))];
    const single = shape.inputs.length === 1;
    const keepsIds = shape.rowPreserving && single && (!below.size || [...below.values()].every((b) => b.keepsIds));
    // A model table under this one decides its own rows too: those reads count here as well.
    const rowReads = dedupe([...shape.rowReads.flatMap(expand), ...[...below.values()].flatMap((b) => b.rowReads)]);
    return { inputs, keepsIds, reads, rowReads };
}

const dedupe = (refs: InputRef[]): InputRef[] => refs.filter((r, i) => refs.findIndex((o) => o.table === r.table && o.field === r.field) === i);

// ── SQL ──────────────────────────────────────────────────────────────────────

export type CompiledRecipe = { sql: string; params: unknown[]; fields: Array<{ key: string; type: string }>; guards: StepGuard[] };

/** A slice of a refresh: the rows of the first table whose id lies after `after` (null: from the start), up to `upTo`. */
export type RecipeSlice = { after: string | null; upTo: string };

/**
 * The SELECT of a recipe whose plan has no errors: the carried system columns (id, created_at,
 * updated_at, created_by) and the declared fields, each cast to its column type. `limit` caps the
 * rows (a preview); `slice` reads one range of the first table's ids; `rowIdKey` the secret of the
 * ids of a group's rows (a recipe with a group throws without it). Throws when the plan has errors.
 */
export function compileRecipe(model: unknown, table: unknown, opts: CompileOptions): CompiledRecipe {
    const plan = planRecipe(model, table);
    if (plan.errors.length || !plan.shape) throw new Error(`The recipe cannot be compiled: ${plan.errors.join('; ')}`);
    const t = table as Obj;
    const steps = (t.recipe as Obj).steps as unknown[];
    const fields = (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => ({ ...f, key: String(f.key), type: String(f.type) }));
    const ordered = opts.ordered === true;
    // What the result carries: the declared fields, and in a preview the columns it is ordered by.
    const end = new Set([...fields.map((f) => f.key), ...(ordered ? sortColumnsOf(steps) : [])]);
    const built = buildCtes(model, table, { shapes: plan.shapes, count: steps.length, end }, opts);
    const select = [...CARRIED_COLUMNS.map(qi), ...fields.map((f) => `CAST(${qi(f.key)} AS ${pgType(f)}) AS ${qi(f.key)}`)];
    const order = ordered ? orderBySql(steps, built.have) ?? '' : '';
    const limit = Number.isInteger(opts.limit) && (opts.limit as number) > 0 ? ` LIMIT ${Number(opts.limit)}` : '';
    return { sql: `WITH ${built.ctes.join(', ')} SELECT ${select.join(', ')} FROM ${qi(built.from)}${order}${limit}`, params: built.params, fields: fields.map((f) => ({ key: f.key, type: f.type })), guards: built.guards };
}

export type CompileOptions = {
    access: CompileContext['access'];
    limit?: number;
    slice?: RecipeSlice;
    rowIdKey?: CompileContext['rowIdKey'];
    /** A preview: the rows in the order of the last sort step (a refresh stores no order). */
    ordered?: boolean;
    /**
     * Only these rows of the first table: a condition over its row as `"r"` (`"r"."id"`), with its
     * bound values. A refresh in parts (recipeIncremental.mts) reads the rows that changed this way.
     */
    restrict?: { sql: string; params: unknown[] };
};

/**
 * The first `count` steps of a recipe whose plan holds, as the WITH part of a statement and the name
 * of its last CTE: what a refresh in parts reads to know where a source row belongs (recipeIncremental.mts).
 * Only the columns `end` are carried to the last of them. Throws when the plan has errors.
 */
export function compileRecipePrefix(model: unknown, table: unknown, count: number, end: readonly string[], opts: CompileOptions): { with: string; params: unknown[]; from: string; shape: Shape } {
    const plan = planRecipe(model, table);
    if (plan.errors.length || !plan.shape) throw new Error(`The recipe cannot be compiled: ${plan.errors.join('; ')}`);
    const built = buildCtes(model, table, { shapes: plan.shapes, count, end: new Set(end) }, opts);
    return { with: `WITH ${built.ctes.join(', ')}`, params: built.params, from: built.from, shape: plan.shapes[count - 1] };
}

/** The columns of the last sort step of a recipe. */
function sortColumnsOf(steps: readonly unknown[]): string[] {
    const sorts = steps.map(stepParts).filter((p) => p?.kind === 'sort' && Array.isArray(p.body));
    const last = sorts[sorts.length - 1];
    return last ? (last.body as Array<{ column: unknown }>).map((s) => String(s.column)) : [];
}

type BuiltCtes = { ctes: string[]; params: unknown[]; guards: StepGuard[]; from: string; have: Set<string> };
/** Which steps to build: the plan's `shapes`, the first `count` steps, the columns needed at the `end`. */
type CteScope = { shapes: readonly Shape[]; count: number; end: ReadonlySet<string> | 'all' };

/**
 * The CTEs of the first `count` steps of a recipe whose plan holds (`shapes`), one per step, each
 * reading the one before, after the compile plan (compilePlan.mts): only the columns `end` and the
 * steps between read, filters moved into the first read where they give the same rows.
 */
function buildCtes(model: unknown, table: unknown, scope: CteScope, opts: CompileOptions): BuiltCtes {
    const { shapes, count, end } = scope;
    const steps = ((table as Obj).recipe as Obj).steps as unknown[];
    const parts = steps.slice(0, count).map((s) => stepParts(s) as { kind: string; body: unknown });
    const kinds = parts.map((p) => {
        const kind = stepKind(p.kind);
        if (!kind) throw new Error(`The step "${p.kind}" cannot be compiled.`);
        return kind;
    });
    const cplan = compilePlan(parts, kinds, shapes.slice(0, count), end, { ordered: opts.ordered === true });
    const out: BuiltCtes = { ctes: [], params: [], guards: [], from: '', have: new Set() };
    parts.forEach((p, i) => {
        const before = i === 0 ? null : shapes[i - 1];
        const ctx: CompileContext = {
            ...contextOf(model, table, `steps[${i}]`), access: opts.access, ...(opts.rowIdKey ? { rowIdKey: opts.rowIdKey } : {}),
            keep: cplan.keep[i], ...(i > 0 ? { have: out.have } : {}), ...(i === 0 && cplan.pushed.length ? { pushed: cplan.pushed } : {}),
        };
        // A filter that moved into the first read passes its rows on: its step keeps its CTE (and its count).
        const part = cplan.moved.has(i) ? { sql: `SELECT * FROM ${qi(out.from)}`, params: [] } : kinds[i].compile(p.body, before, out.from, ctx);
        const sliced = i === 0 ? firstRead(part, opts) : part;
        out.ctes.push(`${qi(`s${i}`)} AS (${sliced.sql})`);
        out.params.push(...sliced.params);
        out.guards.push(...('guards' in part ? part.guards ?? [] : []));
        out.have = new Set('columns' in part && part.columns ? part.columns : haveOf(ctx, before));
        out.from = `s${i}`;
    });
    return out;
}

export type CompiledEffect = { sql: string; params: unknown[]; guards: StepGuard[]; read: StepEffectSql['read'] };

/**
 * The counts of what step `index` of a recipe does (a merge's four outcomes, the cells a retype
 * cannot read), over the steps before it, or null for a step without them. The steps before carry
 * every column; `cap` limits each count (0: none). Throws when the plan has errors.
 */
export function compileStepEffect(model: unknown, table: unknown, index: number, opts: CompileOptions & { cap: number }): CompiledEffect | null {
    const plan = planRecipe(model, table);
    if (plan.errors.length || !plan.shape) throw new Error(`The recipe cannot be compiled: ${plan.errors.join('; ')}`);
    const steps = ((table as Obj).recipe as Obj).steps as unknown[];
    const p = index > 0 ? stepParts(steps[index]) : null;
    const kind = p ? stepKind(p.kind) : null;
    if (!p || !kind?.effect) return null;
    const built = buildCtes(model, table, { shapes: plan.shapes, count: index, end: 'all' }, opts);
    const ctx: CompileContext = { ...contextOf(model, table, `steps[${index}]`), access: opts.access, ...(opts.rowIdKey ? { rowIdKey: opts.rowIdKey } : {}), have: built.have };
    const effect = kind.effect(p.body, plan.shapes[index - 1], built.from, ctx, opts.cap);
    return { sql: `WITH ${built.ctes.join(', ')} ${effect.sql}`, params: [...built.params, ...effect.params], guards: built.guards, read: effect.read };
}

/** The first read with the rows a refresh asks for: a slice of the ids, and the rows of a refresh in parts (`restrict`). */
function firstRead(part: { sql: string; params: unknown[] }, opts: CompileOptions): { sql: string; params: unknown[] } {
    const sliced = opts.slice ? sliceSql(part.sql, part.params, opts.slice) : part;
    if (!opts.restrict) return sliced;
    return { sql: `SELECT * FROM (${sliced.sql}) AS "r" WHERE ${opts.restrict.sql}`, params: [...sliced.params, ...opts.restrict.params] };
}

function sliceSql(sql: string, params: unknown[], slice: RecipeSlice): { sql: string; params: unknown[] } {
    const after = slice.after === null ? '' : ' AND "r"."id" > ?';
    return { sql: `SELECT * FROM (${sql}) AS "r" WHERE "r"."id" <= ?${after}`, params: [...params, slice.upTo, ...(slice.after === null ? [] : [slice.after])] };
}

/** The first table a recipe reads (its `from`), for slicing a refresh by its ids. */
export function firstInputOf(model: unknown, table: unknown): ModelTableRef | null {
    const steps = isObject(table) && isObject(table.recipe) && Array.isArray(table.recipe.steps) ? table.recipe.steps : [];
    const first = stepParts(steps[0]);
    return first && first.kind === 'from' ? inputResolver(model, table)(first.body) : null;
}
