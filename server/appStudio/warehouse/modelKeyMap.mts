/**
 * One thing from several sources: a key map. Customers in the bookkeeping and in the CRM become one
 * table of customers, one row (and one id) per real customer, with the column `from_source` that
 * says which source its values come from.
 *
 *   keyMapPreview(app, userId, input)   read-only: the things it makes, how many are in more than one
 *                                       source, how many only in each, and the rows without a key
 *   createKeyMap(app, input, userId)    the new model table, in one save of the data model
 *
 * The person chooses per source its table, the column that identifies the thing there, a label
 * ("CRM"), and which of its columns fills each column of the thing; and once how keys match:
 *
 *   same   the same value is the same thing
 *   clean  the same after spaces are trimmed and case is folded ("c-17 " is "C-17")
 *
 * and per source, optionally, a mapping table: an ordinary table of the app the person fills, with
 * the source's key in one column and the key of the thing in another ("CRM id C-17 is customer
 * 10377"). A key the mapping table does not hold stays the source's own key.
 *
 * IT IS A RECIPE, nothing of its own: the first source's columns renamed to the thing's (keep,
 * rename, derive), every other source appended with its columns mapped (union `columns`/`values`),
 * a join per mapping table, the key of the thing (`match_key`: a derive or a conditional), and the
 * entity step (core/dataEngine/recipeSteps/entity.mts): one row per key, the values of the first
 * source that has the thing (rule "first" by `source_rank`), an id from the key with the table's own
 * secret (the same at every refresh), and the Unknown row for rows without a key. The person sees and
 * can change each step in the query editor. The first source names every column of the thing; another
 * source may leave one empty.
 *
 * Every name is checked by the steps' own checks; every value is bound. The routes are the owner's
 * alone (routes/studioWarehouseSplit.mts).
 */

import { createRequire } from 'node:module';

import { compileRecipe, planRecipe } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { lockedModelAccess } from './modelAccess.mts';
import { assertWarehouse, candidateOf, freshKey, queueRefresh, realModelDeps, saveOrThrow, type ModelApp, type ModelDeps } from './modelTables.mts';
import { assertOwnerReads, countRows, OPEN } from './queryPreview.mts';
import { rowIdKeyOf } from './rawRows.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const { newTableId } = nodeRequire('../../core/dataEngine/dataModel/ids') as { newTableId: () => string };

type Obj = Record<string, unknown>;
const tablesOf = (m: unknown): Obj[] => (m !== null && typeof m === 'object' && Array.isArray((m as Obj).tables) ? ((m as Obj).tables as unknown[]).filter((t): t is Obj => !!t && typeof t === 'object') : []);

/** The columns the key map's own steps make; a column of the thing may not take one of these names. */
export const KEY_MAP_COLUMNS = Object.freeze({ key: 'match_key', sourceKey: 'source_key', from: 'from_source', rank: 'source_rank' });
const RESERVED: ReadonlySet<string> = new Set(Object.values(KEY_MAP_COLUMNS));

export type KeyMapSource = { table: string; key: string; label: string; columns?: Record<string, string>; map?: { table: string; from: string; to: string } };
export type KeyMapInput = { name: string; sources: KeyMapSource[]; columns: string[]; match: 'same' | 'clean'; unknown?: string };
export type KeyMapPreview = {
    errors: string[]; rows: number; capped: boolean; cap: number;
    /** Things the new table gets (without the Unknown row), and those found in more than one source. */
    things: number; inSeveral: number; unknownRows: number;
    sources: Array<{ label: string; rows: number; only: number }>;
};

/** A text as a literal of the recipe language (a bound value when compiled). */
const literal = (text: string): string => `'${text.replace(/'/g, "''")}'`;

/** The sentences of what is wrong with the choices themselves, before any step is checked. */
function inputErrors(input: KeyMapInput): string[] {
    const out: string[] = [];
    if (input.sources.length < 2) out.push('A key map has two or more sources.');
    const reserved = input.columns.filter((c) => RESERVED.has(c));
    if (reserved.length) out.push(`${reserved.join(', ')} is a column the key map makes itself; give the column of the thing another name.`);
    const first = input.sources[0];
    const unnamed = first ? input.columns.filter((c) => !first.columns?.[c]) : [];
    if (unnamed.length) out.push(`The first source names every column of the thing; ${first?.label ?? ''} has none for ${unnamed.join(', ')}.`);
    input.sources.forEach((s) => {
        const used = Object.values(s.columns ?? {});
        if (new Set(used).size !== used.length || used.includes(s.key)) out.push(`${s.label} uses one of its columns twice.`);
        const extra = Object.keys(s.columns ?? {}).filter((c) => !input.columns.includes(c));
        if (extra.length) out.push(`${s.label} fills ${extra.join(', ')}, which is no column of the thing.`);
    });
    if (new Set(input.sources.map((s) => s.label)).size !== input.sources.length) out.push('Every source has its own label.');
    return out;
}

/** The match key's formula: the source's key, through its mapping table when it has one, cleaned when asked. */
function matchStep(input: KeyMapInput): Obj {
    const clean = (e: string): string => (input.match === 'clean' ? `upper(trim(${e}))` : e);
    const plain = clean(KEY_MAP_COLUMNS.sourceKey);
    const cases = input.sources.flatMap((s, i) => (s.map ? [{ when: `${KEY_MAP_COLUMNS.rank} = '${i + 1}'`, then: clean(`coalesce(${s.map.to}, ${KEY_MAP_COLUMNS.sourceKey})`) }] : []));
    return cases.length ? { conditional: { name: KEY_MAP_COLUMNS.key, cases, else: plain } } : { derive: { [KEY_MAP_COLUMNS.key]: plain } };
}

/** The steps of a key map (the header), the entity step last. */
export function keyMapSteps(input: KeyMapInput): unknown[] {
    const [first, ...rest] = input.sources;
    const own = (c: string): string => (first.columns as Record<string, string>)[c];
    const rename: Record<string, string> = { [first.key]: KEY_MAP_COLUMNS.sourceKey };
    for (const c of input.columns) if (own(c) !== c) rename[own(c)] = c;
    const steps: unknown[] = [
        { from: first.table },
        { keep: [first.key, ...input.columns.map(own)] },
        { rename },
        { derive: { [KEY_MAP_COLUMNS.from]: literal(first.label), [KEY_MAP_COLUMNS.rank]: "'1'" } },
    ];
    rest.forEach((s, i) => {
        const columns: Record<string, string | null> = { [KEY_MAP_COLUMNS.sourceKey]: s.key };
        for (const c of input.columns) columns[c] = s.columns?.[c] ?? null;
        steps.push({ union: { table: s.table, columns, values: { [KEY_MAP_COLUMNS.from]: s.label, [KEY_MAP_COLUMNS.rank]: String(i + 2) } } });
    });
    const maps = new Map<string, { table: string; from: string; to: string }>();
    for (const s of input.sources) if (s.map) maps.set(`${s.map.table}|${s.map.from}|${s.map.to}`, s.map);
    for (const m of maps.values()) steps.push({ join: { table: m.table, on: [[KEY_MAP_COLUMNS.sourceKey, m.from]], cardinality: 'n:1', fields: [m.to] } });
    steps.push(matchStep(input));
    steps.push({ entity: { key: [KEY_MAP_COLUMNS.key], columns: [...input.columns, KEY_MAP_COLUMNS.from], rule: 'first', order: KEY_MAP_COLUMNS.rank, ...(input.unknown?.trim() ? { unknown: input.unknown.trim() } : {}) } });
    return steps;
}

/** The new model table of a key map (not in the model yet), and what is wrong with it. */
export function keyMapTableOf(model: Obj, input: KeyMapInput, id: string = newTableId()): { table: Obj; errors: string[] } {
    const errors = inputErrors(input);
    const name = input.name.trim().slice(0, 120);
    const base: Obj = { id, key: freshKey(model, name), name, layer: 'model', access: lockedModelAccess(), recipe: { steps: [], refresh: 'after_upstream' } };
    if (errors.length) return { table: base, errors };
    const table = { ...candidateOf(model, base, keyMapSteps(input)), keys: [[KEY_MAP_COLUMNS.key]], checks: [{ kind: 'grain', fields: [KEY_MAP_COLUMNS.key], severity: 'block' }] };
    return { table, errors: planRecipe({ ...model, tables: [...tablesOf(model), table] }, table).errors };
}

/** Make the key map's table; written to the audit list and queued for its first refresh. */
export async function createKeyMap(app: ModelApp, input: KeyMapInput, userId: string, deps: ModelDeps = realModelDeps()): Promise<{ tableId: string; jobId: string }> {
    await assertWarehouse(app, deps);
    const model = (await deps.getModel(app)) ?? { tables: [] };
    const made = keyMapTableOf(model, input);
    if (made.errors.length) throw new HttpError(422, 'invalid_key_map', made.errors[0], { errors: made.errors.slice(0, 10) });
    await saveOrThrow(app, { ...model, tables: [...tablesOf(model), made.table] }, deps);
    const tableId = String(made.table.id);
    await deps.audit('studio_wh_model_created', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId, from: input.sources.map((s) => s.table).join(',') });
    return { tableId, jobId: (await queueRefresh(app, tableId, 'created', deps)).jobId };
}

/** The counting statement of a preview over the rows before the entity step (fixed aliases, no value leaves it). */
export function keyMapCountSql(src: { sql: string; params: unknown[] }, sources: number, cap: number): { sql: string; params: unknown[] } {
    const lim = cap > 0 ? `SELECT * FROM "src" LIMIT ${Number(cap)}` : 'SELECT * FROM "src"';
    const k = `CAST("${KEY_MAP_COLUMNS.key}" AS text)`;
    const per = Array.from({ length: sources }, (_x, i) => `, count(*) FILTER (WHERE "s" = 1 AND "r" = '${i + 1}') AS "o${i}", (SELECT count(*) FROM "k" WHERE "r" = '${i + 1}') AS "n${i}"`).join('');
    const sql = `WITH "src" AS (${src.sql}), "lim" AS (${lim}), "k" AS (SELECT CASE WHEN btrim(${k}) = '' THEN NULL ELSE ${k} END AS "k", "${KEY_MAP_COLUMNS.rank}" AS "r" FROM "lim"), `
        + '"g" AS (SELECT "k", count(DISTINCT "r") AS "s", min("r") AS "r" FROM "k" WHERE "k" IS NOT NULL GROUP BY "k") '
        + `SELECT (SELECT count(*) FROM "src") AS "rows", (SELECT count(*) FROM "k" WHERE "k" IS NULL) AS "unknown", count(*) AS "things", count(*) FILTER (WHERE "s" > 1) AS "several"${per} FROM "g"`;
    return { sql, params: [...src.params] };
}

/** What a key map would make, counted before anything is made; counts only, never a value. */
export async function keyMapPreview(app: ModelApp, userId: string, input: KeyMapInput, deps: ModelDeps = realModelDeps()): Promise<KeyMapPreview> {
    await assertWarehouse(app, deps);
    const model = (await deps.getModel(app)) ?? { tables: [] };
    const cap = countRows();
    const none: KeyMapPreview = { errors: [], rows: 0, capped: false, cap, things: 0, inSeveral: 0, unknownRows: 0, sources: [] };
    const made = keyMapTableOf(model, { ...input, name: input.name || 'preview' }, 'tbl_preview');
    if (made.errors.length) return { ...none, errors: made.errors };
    const steps = keyMapSteps(input);
    const before = candidateOf(model, { ...made.table, recipe: { steps: [], refresh: 'manual' } }, steps.slice(0, -1));
    const plan = planRecipe(model, before);
    if (plan.errors.length) return { ...none, errors: plan.errors };
    assertOwnerReads(model, plan, before, app, userId);
    const src = compileRecipe(model, before, { access: OPEN, rowIdKey: rowIdKeyOf(made.table), ...(cap > 0 ? { limit: cap + 1 } : {}) });
    const q = keyMapCountSql(src, input.sources.length, cap);
    const r = (await deps.read(app, q.sql, q.params))[0] ?? {};
    const n = (k: string): number => Number(r[k] ?? 0);
    return {
        errors: [], rows: Math.min(n('rows'), cap > 0 ? cap : Infinity), capped: cap > 0 && n('rows') > cap, cap,
        things: n('things'), inSeveral: n('several'), unknownRows: n('unknown'),
        sources: input.sources.map((s, i) => ({ label: s.label, rows: n(`n${i}`), only: n(`o${i}`) })),
    };
}
