/**
 * Summary tables: a model table with `recipe.summary: true` holds the totals of another model table
 * (its base) per chosen columns and, optionally, per period of one date. Measures on the base read it
 * in place of the base when it can answer (summaryChoice.mts). Its recipe has one fixed shape:
 *
 *   [{ from: <base model table> },
 *    { derive: { <date column>: "date_trunc('<level>', <base date field>)" } },   optional
 *    { group: { by: [<base fields>…, <date column>?], aggregates: { <column>: "sum(f)" | "count(f)" |
 *               "count()" | "min(f)" | "max(f)" … } } }]
 *
 * Every group column keeps the key of its base field, so a filter, a split or a path of a measure
 * query names it the same way on both. The date column holds the start of its period (the app's time
 * zone, as the refresh computes it), a period a coarser question adds up (a day answers a week, a
 * month, a quarter and a year; a month a quarter and a year; a week only a week). A picture in time
 * (measureTime.mts) is never summarised: its periods do not add up.
 *
 *   summarySpecOf(model, table)   the spec of a summary table, or null for any other table
 *   summaryShapeErrors(model, t)  why a table marked as a summary does not have that shape
 *   summariesOf(model, baseRef)   the summary tables of a base table
 *   coversLevel(have, asked)      whether a period of `have` adds up to a period of `asked`
 *
 * LAYER: core/, pure.
 */

import { isModelTable } from '../dataModel/warehouseWords.mts';
import { parseRecipeExpr } from '../recipeDialect.mts';
import { parseAggregate } from '../recipeSteps/group.mts';
import { findTable, tablesOf, type Field, type Model, type Table } from './measurePaths.mts';
import { isPicture } from './measureTime.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The periods a summary keeps its date by. */
export const SUMMARY_LEVELS: readonly string[] = Object.freeze(['day', 'week', 'month', 'quarter', 'year']);

/** The aggregates a summary column may hold, and what a measure reads from them. */
export type SummaryAgg = { fn: 'sum' | 'count' | 'min' | 'max' | 'avg' | 'countDistinct'; column: string | null; key: string };

export type SummarySpec = {
    /** The summary table itself. */
    table: Table;
    /** The model table it summarises. */
    base: Table;
    /** The base fields it groups by (the same key on both). */
    dims: string[];
    /** The date it keeps per period: the base field, the summary column and the level. */
    date: { field: string; col: string; level: string } | null;
    /** Its aggregate columns that are fields of the summary. */
    aggs: SummaryAgg[];
};

const LEVEL_COVERS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    day: ['day', 'week', 'month', 'quarter', 'year'],
    week: ['week'],
    month: ['month', 'quarter', 'year'],
    quarter: ['quarter', 'year'],
    year: ['year'],
});

/** Whether a period of level `have` adds up to a period of level `asked` (a day to a month, not a week to a month). */
export function coversLevel(have: string, asked: string): boolean {
    return Object.hasOwn(LEVEL_COVERS, have) && LEVEL_COVERS[have].includes(asked);
}

function stepOf(step: unknown): { kind: string; body: unknown } | null {
    if (!isObject(step)) return null;
    const keys = Object.keys(step);
    return keys.length === 1 ? { kind: keys[0], body: step[keys[0]] } : null;
}

const fieldsOf = (t: Table): Field[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) as Field[] : []);
const fieldKeys = (t: Table): Set<string> => new Set(fieldsOf(t).map((f) => String(f.key)));

/** `{ col: "date_trunc('<level>', <field>)" }` read as its column, level and field; null otherwise. */
function dateStep(body: unknown): { col: string; level: string; field: string } | null {
    if (!isObject(body)) return null;
    const entries = Object.entries(body);
    if (entries.length !== 1) return null;
    const [col, text] = entries[0];
    const p = parseRecipeExpr(text);
    if (!p.ok || p.node.k !== 'call' || p.node.fn !== 'date_trunc' || p.node.args.length !== 2) return null;
    const [unit, ref] = p.node.args;
    if (unit.k !== 'str' || !SUMMARY_LEVELS.includes(unit.v) || ref.k !== 'ref' || ref.path.length !== 1) return null;
    return { col, level: unit.v, field: ref.path[0] };
}

type Parsed = { base: Table; date: { col: string; level: string; field: string } | null; by: string[]; aggregates: Array<[string, unknown]> };

/** The steps of a summary recipe: from, an optional derive, group; null for any other list. */
function stepsOf(table: Obj): { from: unknown; derive: unknown; group: unknown; three: boolean } | null {
    const recipe = isObject(table.recipe) ? table.recipe : {};
    const steps = Array.isArray(recipe.steps) ? recipe.steps.map(stepOf) : [];
    const kinds = steps.map((st) => st?.kind ?? '').join(',');
    if (kinds !== 'from,group' && kinds !== 'from,derive,group') return null;
    const three = steps.length === 3;
    return { from: steps[0]?.body, derive: three ? steps[1]?.body : undefined, group: steps[steps.length - 1]?.body, three };
}

/** The three parts of a summary recipe, or the sentence of what is not that shape. */
function parseRecipe(model: unknown, table: Obj): Parsed | string {
    const steps = stepsOf(table);
    if (!steps) return 'its steps are "from" a model table, an optional "derive" of one date_trunc, and one "group"';
    const base = findTable(model as Model, steps.from);
    if (!base || !isModelTable(base) || base.id === table.id) return 'it starts "from" another model table, the one it summarises';
    if (isPicture(base)) return 'its table is a picture in time, whose periods do not add up';
    const date = steps.three ? dateStep(steps.derive) : null;
    if (steps.three && !date) return `its middle step derives one column: date_trunc('<${SUMMARY_LEVELS.join(' | ')}>', <a date field>)`;
    const g = isObject(steps.group) ? steps.group : {};
    const by = Array.isArray(g.by) ? g.by.filter((x): x is string => typeof x === 'string') : [];
    if (date && !by.includes(date.col)) return `its group splits by the date column "${date.col}"`;
    return { base, date, by, aggregates: isObject(g.aggregates) ? Object.entries(g.aggregates) : [] };
}

/** Why a table marked as a summary does not have the shape of one (empty when it does). */
export function summaryShapeErrors(model: unknown, table: unknown, where = 'table'): string[] {
    if (!isObject(table)) return [];
    const parsed = parseRecipe(model, table);
    return typeof parsed === 'string' ? [`${where} is a summary: ${parsed}`] : [];
}

const isSummaryMarked = (table: unknown): table is Obj => isObject(table) && isModelTable(table) && isObject(table.recipe) && table.recipe.summary === true;

/** The aggregate columns of a summary a measure can read: kept as fields, over fields of the base. */
function aggsOf(parsed: Parsed, kept: Set<string>, baseKeys: Set<string>): SummaryAgg[] {
    const aggs: SummaryAgg[] = [];
    for (const [key, text] of parsed.aggregates) {
        const a = parseAggregate(text);
        if (!a || !kept.has(key) || (a.column !== null && !baseKeys.has(a.column))) continue;
        aggs.push({ fn: a.fn as SummaryAgg['fn'], column: a.column, key });
    }
    return aggs;
}

/** The spec of a summary table (see the header), or null when `table` is none. */
export function summarySpecOf(model: unknown, table: unknown): SummarySpec | null {
    if (!isSummaryMarked(table)) return null;
    const parsed = parseRecipe(model, table);
    if (typeof parsed === 'string') return null;
    const kept = fieldKeys(table as Table);
    const baseKeys = fieldKeys(parsed.base);
    const splits = parsed.by.filter((k) => k !== parsed.date?.col);
    // A split the summary keeps but a measure cannot name on the base would only make wrong totals look whole: not a summary then.
    if (!splits.every((k) => kept.has(k) && baseKeys.has(k))) return null;
    if (parsed.date && !(kept.has(parsed.date.col) && baseKeys.has(parsed.date.field))) return null;
    return { table: table as Table, base: parsed.base, dims: splits, date: parsed.date, aggs: aggsOf(parsed, kept, baseKeys) };
}

/** The summary tables of a base table (by id or key). */
export function summariesOf(model: unknown, baseRef: unknown): SummarySpec[] {
    const base = findTable(model as Model, baseRef);
    if (!base) return [];
    return tablesOf(model as Model).map((t) => summarySpecOf(model, t)).filter((s): s is SummarySpec => !!s && s.base.id === base.id);
}
