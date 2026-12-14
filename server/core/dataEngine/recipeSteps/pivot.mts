/**
 * `{ pivot: { by: ["<column>", …], column, value, fn, columns: [{ value, name }, …] } }`: values turned
 * into columns. A table with a row per region per quarter and an amount becomes one row per region,
 * with a column per quarter. `by` names the columns that make one row; `column` the column whose
 * values become columns; `columns` the values it turns into columns, each with the name of its new
 * column (the step declares its output: a value it does not list is left out, so the columns are fixed
 * when the step is made); `value` the column whose values fill them, worked out with `fn`: sum, count
 * (the filled values), min, max or first (the first value by the row's id, so a refresh answers the
 * same every time). A new column is empty for a row with no such value.
 *
 * At most STUDIO_QUERY_PIVOT_MAX_COLUMNS values (default 50; 0: no limit). Every name is a column of
 * the step before or a new column name of the key grammar, quoted; every value is bound and cast to
 * the type of `column`; nothing a person types reaches the SQL as text. The whole step is one SELECT
 * with an aggregate per new column and a FILTER (WHERE "column" = value).
 *
 * Lineage: a `by` column passes as a group key; a new column reads `value` and `column` (which value
 * lands in which column depends on it) and is an aggregate. A count here is no plain count: the column
 * it lands in says the value of `column`, so it is not marked as one and is as personal as what it
 * reads. The rows are new rows, one per value of `by`, with the keyed id of a group (group.mts), so
 * the recipe is no longer row-preserving and a refresh rebuilds the table whole. LAYER: core/, pure.
 */

import { createRequire } from 'node:module';

import { keyedIdSql } from './group.mts';
import { columnListErrors, columnOf, isKept, isNewColumnName, isObject, onlyColumnsOf, qi, unknownKeys } from './shared.mts';
import type { Column, ColumnType, Shape, StepKind } from './types.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

export const PIVOT_FNS: readonly string[] = Object.freeze(['sum', 'count', 'min', 'max', 'first']);
const MAX_BY = 8;
const MAX_VALUE_LENGTH = 200;

/** The most values one pivot turns into columns (STUDIO_QUERY_PIVOT_MAX_COLUMNS, default 50; 0: no limit). */
export function pivotMaxColumns(): number {
    return envInt('STUDIO_QUERY_PIVOT_MAX_COLUMNS', 50, { min: 0 });
}

type Value = string | number | boolean;
export type PivotBody = { by: string[]; column: string; value: string; fn: 'sum' | 'count' | 'min' | 'max' | 'first'; columns: Array<{ value: Value; name: string }> };

/** The kind of values a column holds, and the Postgres type a value of `column` is cast to. */
const familyOf = (t: ColumnType): string => (t === 'richtext' || t === 'select' ? 'text' : t);
const PG_TYPES: Readonly<Record<string, string>> = Object.freeze({ number: 'numeric', text: 'text', date: 'date', datetime: 'timestamptz', bool: 'boolean' });

/** Whether `v` is a value a column of this family can be compared with. */
function fitsFamily(v: unknown, family: string): boolean {
    if (family === 'number') return typeof v === 'number' && Number.isFinite(v);
    if (family === 'bool') return typeof v === 'boolean';
    if (typeof v !== 'string' || v.length > MAX_VALUE_LENGTH) return false;
    return family === 'text' || !Number.isNaN(Date.parse(v));
}

function valueColumnErrors(body: Record<string, unknown>, before: Shape | null, where: string): string[] {
    const col = columnOf(before, body.value);
    if (!col) return [`${where}.value must name a column at this step`];
    if (body.value === body.column) return [`${where}: column and value must be two different columns`];
    const fn = String(body.fn);
    if (!PIVOT_FNS.includes(fn)) return [`${where}.fn must be one of ${PIVOT_FNS.join(', ')}`];
    if (fn === 'sum' && col.type !== 'number' && col.type !== 'any') return [`${where}.value must be a number column to add up`];
    if ((fn === 'min' || fn === 'max') && !['number', 'text', 'date', 'datetime', 'any'].includes(familyOf(col.type))) return [`${where}.value must hold numbers, texts or dates for a ${fn}`];
    return [];
}

function columnsErrors(body: Record<string, unknown>, family: string, where: string): string[] {
    const list = body.columns;
    const cap = pivotMaxColumns();
    if (!Array.isArray(list) || list.length < 1 || (cap > 0 && list.length > cap)) return [`${where}.columns must list 1 to ${cap > 0 ? cap : 'any number of'} values, each { value, name }`];
    const out: string[] = [];
    const by = Array.isArray(body.by) ? body.by : [];
    list.forEach((c, i) => {
        if (!isObject(c) || Object.keys(c).some((k) => k !== 'value' && k !== 'name')) out.push(`${where}.columns[${i}] must be { value, name }`);
        else if (!isNewColumnName(c.name) || by.includes(c.name)) out.push(`${where}.columns[${i}].name must be a new column name (lower case letters, digits and _, starting with a letter)`);
        else if (!fitsFamily(c.value, family)) out.push(`${where}.columns[${i}].value is no value of ${String(body.column)}`);
    });
    if (out.length) return out;
    const items = list as Array<{ value: Value; name: string }>;
    if (new Set(items.map((c) => c.name)).size !== items.length) out.push(`${where}.columns names a new column twice`);
    if (new Set(items.map((c) => JSON.stringify(c.value))).size !== items.length) out.push(`${where}.columns lists a value twice`);
    return out;
}

/** The SQL of one new column: the aggregate of `value` over the rows whose `column` is the bound value. */
function cellSql(o: PivotBody, cast: string): string {
    const v = qi(o.value);
    const when = `FILTER (WHERE ${qi(o.column)} = CAST(? AS ${cast}))`;
    if (o.fn === 'first') return `(array_agg(${v} ORDER BY "id") ${when})[1]`;
    return `${o.fn}(${v}) ${when}`;
}

export const pivotStep: StepKind = {
    kind: 'pivot',
    check(body, before, ctx) {
        const where = `${ctx.where}.pivot`;
        if (!isObject(body)) return [`${where} must be { by: [ … ], column, value, fn, columns: [{ value, name }, …] }`];
        const out = [...unknownKeys(body, ['by', 'column', 'value', 'fn', 'columns'], where), ...columnListErrors(body.by, before, MAX_BY, `${where}.by`)];
        const col = columnOf(before, body.column);
        const family = col ? familyOf(col.type) : '';
        if (!col) out.push(`${where}.column must name a column at this step`);
        else if (!Object.hasOwn(PG_TYPES, family)) out.push(`${where}.column must hold numbers, texts, dates or yes/no`);
        if (Array.isArray(body.by) && (body.by.includes(body.column) || body.by.includes(body.value))) out.push(`${where}.by may not name the column or the value`);
        out.push(...valueColumnErrors(body, before, where));
        if (out.length) return out;
        return columnsErrors(body, family, where);
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = body as PivotBody;
        const keys: Column[] = o.by.map((k) => ({ ...(columnOf(b, k) as Column), how: 'group_key' }));
        const value = columnOf(b, o.value) as Column;
        const column = columnOf(b, o.column) as Column;
        const type: ColumnType = o.fn === 'sum' || o.fn === 'count' ? 'number' : value.type;
        const reads = [...value.reads, ...column.reads.filter((r) => !value.reads.some((x) => x.table === r.table && x.field === r.field))];
        const made: Column[] = o.columns.map((c) => ({ key: c.name, type, reads: reads.map((r) => ({ ...r })), how: 'aggregate', ...(o.fn === 'count' ? {} : { agg: o.fn }), computed: true }));
        return { ...b, columns: [...keys, ...made], rowPreserving: false };
    },
    compile(body, before, from, ctx) {
        const o = body as PivotBody;
        const cast = PG_TYPES[familyOf((columnOf(before, o.column) as Column).type)];
        const by = o.by.map(qi);
        const key = ctx.rowIdKey?.();
        if (!key) throw new Error('pivot: the ids of its rows need the secret of the table (rowIdKey).');
        // The id of a row: the keyed digest of its `by` values, as a group gives it.
        const id = keyedIdSql('gr_', by, key);
        const kept = o.columns.filter((c) => isKept(ctx, c.name));
        const cells = kept.map((c) => `${cellSql(o, cast)} AS ${qi(c.name)}`);
        return {
            sql: `SELECT ${[`${id.sql} AS "id"`, 'NOW() AS "created_at"', 'NOW() AS "updated_at"', 'CAST(NULL AS text) AS "created_by"', ...by, ...cells].join(', ')} FROM ${qi(from)} GROUP BY ${by.join(', ')}`,
            params: [...id.params, ...kept.map((c) => c.value)],
            columns: [...o.by, ...kept.map((c) => c.name)],
        };
    },
    needs(body, before) {
        const o = body as PivotBody;
        return onlyColumnsOf(before, [...o.by, o.column, o.value]);
    },
};
