/**
 * `{ window: { fn, name, column?, partition?: ["<column>", …], order?: [{ column, desc? }, …] } }`: a
 * new column worked out over the rows around each row, without changing which rows there are. Four
 * kinds, each one window function of one statement:
 *
 *   fn "running_total"  the sum of `column` over the rows before it and the row itself, in `order`
 *                       ("running total of amount per customer by date")
 *   fn "rank"           the place of the row in `order` (1 for the first; rows that tie share it)
 *                       ("rank within region by amount, highest first")
 *   fn "previous"       the value of `column` in the row before it, in `order` (empty for the first)
 *   fn "share"          `column` as a fraction of its total over the rows of the partition
 *                       (empty when that total is 0)
 *
 * `partition` lists the columns whose rows are counted apart (per customer, per region); none: all
 * rows together. A running total and a previous value break ties in `order` by the row's id, so a
 * refresh gives the same answer every time; a rank does not, so rows that tie share their place.
 *
 * Every name is a column of the step before, quoted; the name of the new column follows the key
 * grammar; nothing a person types reaches the SQL as text. The rows are not changed: a filter on a
 * column before this step would change the totals, so no filter moves past it (no passesFilter), and
 * a refresh fills a recipe with this step in one statement (refreshFill.mts slices only row-local
 * recipes).
 *
 * Lineage: the new column reads its column, its partition and its order (they decide its value) and
 * is `derived`. The rows keep their ids, but a row's new value is made from the rows around it (the
 * previous value, a running total), so the rows count as no rows of the table before
 * (`rowPreserving: false`): an erase of a person empties the table until its refresh, instead of
 * leaving their value in a neighbour's row. LAYER: core/, pure.
 */

import { columnListErrors, columnOf, haveOf, isKept, isNewColumnName, isObject, mergeReads, onlyColumnsOf, qi, readsOfColumns, unknownKeys } from './shared.mts';
import type { ColumnType, Shape, StepKind } from './types.mts';

export const WINDOW_FNS: readonly string[] = Object.freeze(['running_total', 'rank', 'previous', 'share']);
const MAX_PARTITION = 4;
const MAX_ORDER = 4;

type Order = { column: string; desc?: boolean };
export type WindowBody = { fn: 'running_total' | 'rank' | 'previous' | 'share'; name: string; column?: string; partition?: string[]; order?: Order[] };

const NUMBER_FNS: ReadonlySet<string> = new Set(['running_total', 'share']);
const ORDERED_FNS: ReadonlySet<string> = new Set(['running_total', 'rank', 'previous']);

function orderErrors(order: unknown, before: Shape | null, where: string): string[] {
    if (!Array.isArray(order) || order.length < 1 || order.length > MAX_ORDER) return [`${where}.order must list 1 to ${MAX_ORDER} columns: [{ "column": "<column>", "desc": true }]`];
    const out: string[] = [];
    order.forEach((o, i) => {
        const fits = isObject(o) && Object.keys(o).every((k) => k === 'column' || k === 'desc') && (o.desc === undefined || typeof o.desc === 'boolean');
        if (!fits) out.push(`${where}.order[${i}] must be { column, desc? }`);
        else if (!columnOf(before, o.column)) out.push(`${where}.order[${i}] names ${JSON.stringify(o.column)}, not a column at this step`);
    });
    const names = order.map((o) => (isObject(o) ? o.column : null));
    if (!out.length && new Set(names).size !== names.length) out.push(`${where}.order names a column twice`);
    return out;
}

function columnErrors(body: Record<string, unknown>, before: Shape | null, where: string): string[] {
    const fn = String(body.fn);
    if (fn === 'rank') return body.column === undefined ? [] : [`${where}.column is not used by a rank: the order says what is ranked`];
    const col = columnOf(before, body.column);
    if (!col) return [`${where}.column must name a column at this step`];
    if (NUMBER_FNS.has(fn) && col.type !== 'number' && col.type !== 'any') return [`${where}.column must be a number column for a ${fn === 'share' ? 'share of the total' : 'running total'}`];
    return [];
}

/** The columns a window step reads: its column, its partition and its order. */
function readsOf(o: WindowBody): string[] {
    return [...(o.column ? [o.column] : []), ...(o.partition ?? []), ...(o.order ?? []).map((x) => x.column)];
}

/** The window function of a body over quoted names (every name a column of the step before). */
export function windowSql(o: WindowBody): string {
    const partition = o.partition?.length ? `PARTITION BY ${o.partition.map(qi).join(', ')} ` : '';
    const terms = (o.order ?? []).map((x) => `${qi(x.column)} ${x.desc ? 'DESC' : 'ASC'} NULLS LAST`);
    // A tie in the order goes to the lower id, so a refresh answers the same every time (a rank keeps its ties).
    const order = (tie: boolean): string => `ORDER BY ${[...terms, ...(tie ? ['"id"'] : [])].join(', ')}`;
    const col = o.column ? qi(o.column) : '';
    switch (o.fn) {
        case 'running_total': return `SUM(${col}) OVER (${partition}${order(true)} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`;
        case 'rank': return `CAST(RANK() OVER (${partition}${order(false)}) AS double precision)`;
        case 'previous': return `LAG(${col}) OVER (${partition}${order(true)})`;
        case 'share': return `CAST(${col} AS double precision) / NULLIF(SUM(${col}) OVER (${partition.trim()}), 0)`;
    }
}

export const windowStep: StepKind = {
    kind: 'window',
    check(body, before, ctx) {
        const where = `${ctx.where}.window`;
        if (!isObject(body)) return [`${where} must be { fn, name, column?, partition?, order? }`];
        const out = unknownKeys(body, ['fn', 'name', 'column', 'partition', 'order'], where);
        if (!WINDOW_FNS.includes(String(body.fn))) return [...out, `${where}.fn must be one of ${WINDOW_FNS.join(', ')}`];
        if (!isNewColumnName(body.name)) out.push(`${where}.name is not a column name (lower case letters, digits and _, starting with a letter)`);
        else if (columnOf(before, body.name)) out.push(`${where}: "${body.name}" is already a column; a new column has a new name`);
        out.push(...columnErrors(body, before, where));
        if (body.partition !== undefined && !(Array.isArray(body.partition) && body.partition.length === 0)) out.push(...columnListErrors(body.partition, before, MAX_PARTITION, `${where}.partition`));
        const fn = String(body.fn);
        if (ORDERED_FNS.has(fn)) out.push(...orderErrors(body.order, before, where));
        else if (body.order !== undefined) out.push(`${where}.order is not used by a share of the total`);
        return out;
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = body as WindowBody;
        const type: ColumnType = o.fn === 'previous' ? (columnOf(b, o.column)?.type ?? 'any') : 'number';
        return { ...b, columns: [...b.columns, { key: o.name, type, reads: mergeReads(readsOfColumns(b, readsOf(o))), how: 'derived', computed: true }], rowPreserving: false };
    },
    compile(body, before, from, ctx) {
        const o = body as WindowBody;
        const columns = haveOf(ctx, before);
        // A column nobody reads later is not made (column pruning).
        if (!isKept(ctx, o.name)) return { sql: `SELECT * FROM ${qi(from)}`, params: [], columns };
        return { sql: `SELECT ${qi(from)}.*, ${windowSql(o)} AS ${qi(o.name)} FROM ${qi(from)}`, params: [], columns: [...columns, o.name] };
    },
    needs(body, before, after) {
        const o = body as WindowBody;
        const rest = [...after].filter((k) => k !== o.name);
        // The order breaks ties by the id, which every step carries.
        return onlyColumnsOf(before, after.has(o.name) ? [...rest, ...readsOf(o)] : rest);
    },
};
