/**
 * "Make this a model": the plan for a flat model table (one export with the customer, the product and
 * the date on every order line), found from its rows, and the plan made in one save.
 *
 *   modelPlan(app, userId, tableId)            read-only: what one row is, the things in the table with
 *                                              their keys and columns and the counts of each split, the
 *                                              columns that are no thing, the columns that stay with the
 *                                              events, and the main date
 *   applyModelPlan(app, tableId, input, userId)  every chosen thing split off (modelSplit.mts), the
 *                                              original linked to each by its key (modelLinks.mts) and
 *                                              its grain set, in ONE save of the data model
 *
 * HOW THE THINGS ARE FOUND. Counted in the database over the rows of the table (at most
 * STUDIO_QUERY_COUNT_ROWS of them, as the owner reads them), never a value of a row:
 *
 *   1. per column: how many values and empty rows; the columns unique on their own, else the first
 *      pair of columns unique together, are what one row is (the events' own identity: they stay)
 *   2. per candidate key (a text or number column that repeats, not part of what one row is): for
 *      every other column, how many keys have more than one value of it. A column the key decides in
 *      nearly every key (at most 5% of the keys disagree, and at most one of a handful) goes with it
 *   3. a key that decides the main date (the date with the most days) identifies an event (an order),
 *      not a thing, and stays; a key that decides nothing is no thing (a region with five values)
 *   4. two keys that decide each other are one thing: the one whose name says it is a number or a
 *      code is its key. The key that takes the most columns goes first; a column one thing took is
 *      not offered again ("Region stays in Customer")
 *   5. each thing is counted as its split would be (modelSplit.mts splitCounts): rows, repeats,
 *      keys whose rows disagree, rows without a key
 *
 * The rule for disagreeing rows is the newest by the main date, else the most common value; rows
 * without a key go to the Unknown row. A personal column may be a key; its plan holds counts only.
 * The app's calendar needs no link: a measure on the main date reads the calendar by that date, so
 * the plan names it and nothing is saved for it.
 *
 * Every name in a statement is quoted and comes from the plan of the table's own steps; every value
 * is bound. The routes are the owner's alone (routes/studioWarehouseSplit.mts).
 */

import { qi } from '../../core/dataEngine/recipeSteps/shared.mts';
import { modelWithLink } from './modelLinks.mts';
import { modelWithGrain, modelWithSplit, splitCounts, splitSourceOf, type SplitRule, type SplitSource } from './modelSplit.mts';
import { assertWarehouse, queueRefresh, realModelDeps, saveOrThrow, type ModelApp, type ModelDeps } from './modelTables.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The column types a plan reads; the ones a thing may be identified by. */
const SCALAR: ReadonlySet<string> = new Set(['text', 'select', 'number', 'date', 'datetime', 'bool']);
const KEY_TYPES: ReadonlySet<string> = new Set(['text', 'select', 'number']);
const DATE_TYPES: ReadonlySet<string> = new Set(['date', 'datetime']);
const TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'select']);
/** At most this many columns are read, candidate keys tried, and columns paired for what one row is. */
const MAX_COLUMNS = 60;
const MAX_CANDIDATES = 12;
const MAX_PAIRED = 6;
/** At most this share of the keys may disagree on a column that goes with them. */
const TOLERANCE = 0.05;
/** A name that says a column is a number or a code (a customer no., a product code). */
const KEY_NAME = /(^|[\s_.-])(id|no|nr|nummer|number|num|code|key|sku)\.?$|^(id|no|nr|code)[\s_.-]/i;

export type PlanThing = {
    key: string; name: string; columns: string[]; rule: SplitRule; order?: string; unknown: string;
    /** How many keys the table has (its rows, without the Unknown row). */
    values: number;
    newRows: number; collapsed: number; unknownRows: number; disagree: number;
    disagreeColumns: Array<{ key: string; disagree: number }>;
};
export type PlanNotThing = { column: string; values: number; within: string | null };
export type ModelPlan = {
    errors: string[];
    rows: number; capped: boolean; cap: number;
    grain: { fields: string[] } | null;
    things: PlanThing[];
    notThings: PlanNotThing[];
    facts: string[];
    date: { field: string; days: number; calendar: boolean } | null;
};

type Col = { key: string; name: string; type: string };
type Stats = { n: number; rows: number; values: number[]; empty: number[]; days: number[] };

const emptyRead = (c: Col, a: string): string => (TEXT_TYPES.has(c.type) ? `(${a} IS NULL OR btrim(CAST(${a} AS text)) = '')` : `${a} IS NULL`);
const alias = (i: number): string => `"c${i}"`;

/** The common part of each statement: the rows, and at most the cap of them with fixed column aliases. */
function limited(s: SplitSource, cols: Col[]): string {
    const lim = s.cap > 0 ? ` LIMIT ${Number(s.cap)}` : '';
    return `WITH "src" AS (${s.src.sql}), "lim" AS MATERIALIZED (SELECT ${cols.map((c, i) => `${qi(c.key)} AS ${alias(i)}`).join(', ')} FROM "src"${lim})`;
}

/** Statement 1: rows, and per column its values, its empty rows and (a date) its days. */
export function statsSql(s: SplitSource, cols: Col[]): { sql: string; params: unknown[] } {
    const parts = cols.flatMap((c, i) => [
        `count(DISTINCT ${alias(i)}) AS "v${i}"`, `count(*) FILTER (WHERE ${emptyRead(c, alias(i))}) AS "e${i}"`,
        ...(DATE_TYPES.has(c.type) ? [`count(DISTINCT CAST(${alias(i)} AS date)) AS "dd${i}"`] : []),
    ]);
    return { sql: `${limited(s, cols)} SELECT (SELECT count(*) FROM "src") AS "rows", count(*) AS "n", ${parts.join(', ')} FROM "lim"`, params: [...s.src.params] };
}

/**
 * One row per key column `k` of `keys`: `keys` (its groups) and per other column `d<j>`, how many of
 * its groups `test(j)` holds for. Statement 2 asks which columns are unique together with a wide
 * column (a group with more rows than values of the other column breaks it); statement 3 asks which
 * columns a candidate key decides (a group with more than one value of the other column disagrees).
 */
function groupedSql(s: SplitSource, cols: Col[], keys: number[], test: (j: number) => string, filledOnly: boolean): { sql: string; params: unknown[] } {
    const groups = keys.map((k) => {
        const ds = cols.map((_c, j) => j).filter((j) => j !== k).map((j) => `${test(j)} AS "d${j}"`);
        const where = filledOnly ? ` WHERE NOT ${emptyRead(cols[k], alias(k))}` : '';
        return `"g${k}" AS (SELECT ${['1 AS "one"', ...ds].join(', ')} FROM "lim"${where} GROUP BY ${alias(k)})`;
    });
    const arms = keys.map((k) => `SELECT ${[`${k} AS "cand"`, 'count(*) AS "keys"', ...cols.map((_c, j) => (j === k ? `0 AS "d${j}"` : `count(*) FILTER (WHERE "d${j}") AS "d${j}"`))].join(', ')} FROM "g${k}"`);
    return { sql: `${limited(s, cols)}, ${groups.join(', ')} ${arms.join(' UNION ALL ')}`, params: [...s.src.params] };
}

/** Statement 3: per candidate key, how many of its keys have more than one value of each other column. */
export function decidesSql(s: SplitSource, cols: Col[], candidates: number[]): { sql: string; params: unknown[] } {
    return groupedSql(s, cols, candidates, (j) => `count(DISTINCT ${alias(j)}) > 1`, true);
}

/** A name for a thing from its key: "Customer no." and `customer_no` become "Customer". */
export function thingName(c: Col): string {
    const words = (c.name || c.key).replace(/_+/g, ' ').trim();
    const base = words.replace(/\s+(no\.?|nr\.?|nummer|number|num|code|id|key|sku)$/i, '').trim() || words;
    return base ? base.charAt(0).toUpperCase() + base.slice(1) : c.key;
}

const allowed = (keys: number): number => Math.floor(keys * TOLERANCE);

type Found = { k: number; decides: Set<number>; keys: number };

/** The things in the table (step 3 and 4 of the header): chosen keys with their columns, and the columns that are no thing. */
export function chooseThings(cols: Col[], st: Stats, found: Found[], o: { grain: number[]; date: number | null }): { things: Array<{ k: number; columns: number[] }>; notThings: Array<{ k: number; within: number | null }> } {
    const by = new Map(found.map((f) => [f.k, f]));
    const usable = found.filter((f) => f.decides.size > 0 && !(o.date !== null && f.decides.has(o.date)));
    const better = (a: number, b: number): number => (Number(KEY_NAME.test(cols[b].name) || KEY_NAME.test(cols[b].key)) - Number(KEY_NAME.test(cols[a].name) || KEY_NAME.test(cols[a].key))) || (st.values[b] - st.values[a]) || (a - b);
    usable.sort((a, b) => (b.decides.size - a.decides.size) || better(a.k, b.k));
    const claimed = new Map<number, number>();
    const things: Array<{ k: number; columns: number[] }> = [];
    for (const f of usable) {
        if (claimed.has(f.k)) continue;
        // Keys that decide each other are one thing: the best named of them is its key.
        const same = [f.k, ...[...f.decides].filter((j) => by.get(j)?.decides.has(f.k))].filter((j) => !claimed.has(j));
        const k = [...same].sort(better)[0];
        const columns = [...new Set([...f.decides, f.k])].filter((j) => j !== k && !claimed.has(j) && !o.grain.includes(j)).sort((a, b) => a - b);
        if (!columns.length) continue;
        things.push({ k, columns });
        claimed.set(k, k);
        for (const j of columns) claimed.set(j, k);
    }
    const notThings = found.filter((f) => !things.some((t) => t.k === f.k)).map((f) => ({ k: f.k, within: claimed.has(f.k) ? claimed.get(f.k) as number : null }));
    return { things, notThings };
}

/** The main date: the date or time column with the most days, not part of what one row is. */
function mainDate(cols: Col[], st: Stats): number | null {
    let best: number | null = null;
    cols.forEach((c, i) => {
        if (!DATE_TYPES.has(c.type) || st.values[i] === 0) return;
        if (best === null || (st.days[i] ?? 0) > (st.days[best] ?? 0)) best = i;
    });
    return best;
}

async function statsOf(app: ModelApp, s: SplitSource, cols: Col[], deps: ModelDeps): Promise<Stats> {
    const q = statsSql(s, cols);
    const r = (await deps.read(app, q.sql, q.params))[0] ?? {};
    const n = (k: string): number => Number(r[k] ?? 0);
    return { n: n('n'), rows: n('rows'), values: cols.map((_c, i) => n(`v${i}`)), empty: cols.map((_c, i) => n(`e${i}`)), days: cols.map((_c, i) => n(`dd${i}`)) };
}

/**
 * What one row is: a column unique on its own, else the pair of a wide column and another that is
 * unique together with the fewest values (an order number and a line, not an order number and an
 * amount). Statement 2 is asked only when no column is unique on its own.
 */
async function grainOf(app: ModelApp, s: SplitSource, cols: Col[], st: Stats, deps: ModelDeps): Promise<number[] | null> {
    const unique = cols.findIndex((_c, i) => st.empty[i] === 0 && st.values[i] === st.n);
    if (unique >= 0) return [unique];
    const wide = cols.map((_c, i) => i).filter((i) => st.values[i] > 1).sort((a, b) => st.values[b] - st.values[a]).slice(0, MAX_PAIRED);
    if (!wide.length || st.n < 2) return null;
    const q = groupedSql(s, cols, wide, (j) => `count(*) > count(DISTINCT ${alias(j)})`, false);
    const pairs: Array<[number, number]> = [];
    for (const r of await deps.read(app, q.sql, q.params)) {
        const w = Number(r.cand);
        cols.forEach((_c, j) => { if (j !== w && st.empty[j] === 0 && st.values[j] > 1 && Number(r[`d${j}`] ?? 1) === 0) pairs.push([w, j]); });
    }
    pairs.sort((p, q2) => (st.values[p[0]] + st.values[p[1]]) - (st.values[q2[0]] + st.values[q2[1]]) || p[0] - q2[0] || p[1] - q2[1]);
    return pairs.length ? [...pairs[0]].sort((a, b) => a - b) : null;
}

async function foundOf(app: ModelApp, s: SplitSource, at: { cols: Col[]; st: Stats; grain: number[] }, deps: ModelDeps): Promise<Found[]> {
    const { cols, st, grain } = at;
    // A thing repeats: on average every key has two rows or more.
    const repeats = (i: number): boolean => st.values[i] > 1 && st.values[i] * 2 <= st.n - st.empty[i];
    const candidates = cols.map((_c, i) => i).filter((i) => KEY_TYPES.has(cols[i].type) && repeats(i) && !grain.includes(i))
        .sort((a, b) => st.values[b] - st.values[a]).slice(0, MAX_CANDIDATES);
    if (!candidates.length) return [];
    const q = decidesSql(s, cols, candidates);
    const rows = await deps.read(app, q.sql, q.params);
    // A column goes with a key when it varies at all, is not unique, and nearly every key has one value of it.
    const movable = (j: number): boolean => st.values[j] > 1 && st.values[j] < st.n;
    return rows.map((r) => {
        const k = Number(r.cand);
        const keys = Number(r.keys ?? 0);
        const decides = new Set(cols.map((_c, j) => j).filter((j) => j !== k && movable(j) && Number(r[`d${j}`] ?? 0) <= allowed(keys)));
        return { k, decides, keys };
    });
}

/** The plan of "Make this a model" for a model table (the header); nothing is saved. */
export async function modelPlan(app: ModelApp, userId: string, tableId: string, deps: ModelDeps = realModelDeps()): Promise<ModelPlan> {
    await assertWarehouse(app, deps);
    const s = await splitSourceOf(app, userId, tableId, deps);
    const none = { rows: 0, capped: false, grain: null, things: [], notThings: [], facts: [], date: null };
    if (!('src' in s)) return { ...none, errors: s.errors, cap: 0 };
    const fields = (Array.isArray(s.table.fields) ? s.table.fields.filter(isObject) : []);
    const nameOf = (k: string): string => String(fields.find((f) => f.key === k)?.name ?? '') || k;
    const cols: Col[] = s.columns.filter((c) => SCALAR.has(c.type)).slice(0, MAX_COLUMNS).map((c) => ({ key: c.key, name: nameOf(c.key), type: c.type }));
    if (!cols.length) return { ...none, errors: [], cap: s.cap };
    const st = await statsOf(app, s, cols, deps);
    const grain = (await grainOf(app, s, cols, st, deps)) ?? [];
    const date = mainDate(cols, st);
    const found = await foundOf(app, s, { cols, st, grain }, deps);
    const chosen = chooseThings(cols, st, found, { grain, date });
    const things: PlanThing[] = [];
    for (const c of chosen.things) {
        const name = thingName(cols[c.k]);
        const shape: { key: string[]; columns: string[]; rule: SplitRule; order?: string; unknown: string } = {
            key: [cols[c.k].key], columns: c.columns.map((j) => cols[j].key), rule: date === null ? 'common' : 'newest', ...(date === null ? {} : { order: cols[date].key }), unknown: `Unknown ${name.toLowerCase()}`,
        };
        const counts = await splitCounts(app, s, shape, deps);
        things.push({
            key: cols[c.k].key, name, columns: shape.columns, rule: shape.rule, ...(shape.order ? { order: shape.order } : {}), unknown: shape.unknown,
            values: counts.newRows - 1, newRows: counts.newRows, collapsed: counts.collapsed, unknownRows: counts.unknownRows, disagree: counts.disagree,
            disagreeColumns: counts.columns.filter((x) => x.disagree > 0),
        });
    }
    const moved = new Set(things.flatMap((x) => x.columns));
    const calendar = isObject(s.model.calendar);
    const thingOf = (k: number | null): string | null => (k === null ? null : things.find((x) => x.key === cols[k].key)?.name ?? null);
    return {
        errors: [], rows: Math.min(st.rows, s.cap > 0 ? s.cap : Infinity), capped: s.cap > 0 && st.rows > s.cap, cap: s.cap,
        grain: grain.length ? { fields: grain.map((i) => cols[i].key) } : null,
        things,
        notThings: chosen.notThings.map((x) => ({ column: cols[x.k].key, values: st.values[x.k], within: thingOf(x.within) })),
        facts: s.columns.map((c) => c.key).filter((k) => !moved.has(k)),
        date: date === null ? null : { field: cols[date].key, days: st.days[date], calendar },
    };
}

// ── Apply ───────────────────────────────────────────────────────────────────

export type PlanThingInput = { key: string; name: string; columns: string[]; rule: SplitRule; order?: string; unknown?: string };
export type ApplyPlanInput = { things: PlanThingInput[]; grain?: string[]; grainLabel?: string | null; confirm?: boolean };
export type AppliedPlan = { tableId: string; things: Array<{ tableId: string; key: string; name: string; jobId: string }>; originalJobId: string | null };

/**
 * The model after the plan: each thing split off (its columns leave the original, which keeps the key),
 * the original's key linked to the thing, and what one row is. Throws an HttpError for a plan that
 * cannot be made (a 409 model_fields_in_use with the list while moved columns are in use, until confirm).
 */
export function modelWithPlan(model: Obj | null, tableId: string, input: ApplyPlanInput, def?: unknown): { model: Obj; made: Array<{ tableId: string; key: string; name: string }> } {
    let next = model as Obj;
    const made: Array<{ tableId: string; key: string; name: string }> = [];
    for (const thing of input.things) {
        const r = modelWithSplit(next, tableId, { ...thing, key: [thing.key], dropColumns: thing.columns.length > 0, confirm: input.confirm === true }, def);
        next = r.model;
        made.push({ tableId: r.tableId, key: thing.key, name: thing.name });
    }
    for (const m of made) next = modelWithLink(next, tableId, { field: m.key, toTable: m.tableId, toField: m.key }).model;
    if (input.grain?.length) next = modelWithGrain(next, tableId, { fields: input.grain, label: input.grainLabel ?? null });
    return { model: next, made };
}

/** Make the plan in one save; each new table and the original are written to the audit list and queued for a refresh. */
export async function applyModelPlan(app: ModelApp, tableId: string, input: ApplyPlanInput, userId: string, deps: ModelDeps = realModelDeps()): Promise<AppliedPlan> {
    await assertWarehouse(app, deps);
    const done = modelWithPlan(await deps.getModel(app), tableId, input, app.definition);
    await saveOrThrow(app, done.model, deps);
    const target = { type: 'studio_app' as const, id: app.id, orgId: app.organizationId ?? null };
    const things: AppliedPlan['things'] = [];
    for (const m of done.made) {
        await deps.audit('studio_wh_model_created', target, userId, { tableId: m.tableId, from: tableId });
        await deps.audit('studio_wh_model_link', target, userId, { tableId, field: m.key, toTable: m.tableId, removed: false });
        things.push({ ...m, jobId: (await queueRefresh(app, m.tableId, 'created', deps)).jobId });
    }
    await deps.audit('studio_wh_model_recipe', target, userId, { tableId, things: done.made.length });
    const originalJobId = done.made.some((m) => input.things.find((x) => x.key === m.key)?.columns.length) ? (await queueRefresh(app, tableId, 'recipe', deps)).jobId : null;
    return { tableId, things, originalJobId };
}
