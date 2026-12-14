/**
 * `{ retype: { "<column>": { to, decimal?, order? }, … } }`: columns read as another type.
 *
 *   to: "number"    a text as a number; `decimal` is "," or "." (the decimal sign of the column)
 *   to: "date"      a text as a date; `order` is "dmy", "mdy" or "ymd" (how a date in digits is written)
 *   to: "datetime"  a text as a date and time (same `order`); also a date as the start of its day
 *   to: "bool"      a text as yes or no
 *   to: "text"      a number, a date, a time or yes/no as text; a time as its date with `to: "date"`
 *
 * How a text is read, and the rule for a value that cannot be read (it becomes empty and is counted,
 * a refresh never stops on it), is readValues.mts. The `effect` counts, per column, the values that
 * held something and could not be read, so the step says how many cells it emptied.
 *
 * Lineage: a column keeps its name and its reads, with its new type; it is `computed` (a value read
 * from text is made from its source, like a formula). LAYER: core/, pure.
 */

import { boolSql, dateSql, DATE_ORDERS, DECIMAL_SIGNS, filledSql, numberSql, type DateOrder, type DecimalSign } from './readValues.mts';
import { CARRIED_COLUMNS, columnOf, haveOf, isKept, isObject, onlyColumnsOf, qi, unknownKeys } from './shared.mts';
import type { ColumnType, Shape, StepKind } from './types.mts';
import type { SqlPart } from '../exprTree.mts';

/** The types a column may be read as. */
export const RETYPE_TARGETS: readonly string[] = Object.freeze(['number', 'date', 'datetime', 'bool', 'text']);
const MAX_COLUMNS = 50;

type Target = { to: string; decimal?: DecimalSign; order?: DateOrder };

const isTextLike = (t: ColumnType): boolean => t === 'text' || t === 'richtext' || t === 'select' || t === 'any';
/** Whether a target reads a text (and so can meet a value it cannot read). */
const readsText = (from: ColumnType, to: string): boolean => isTextLike(from) && to !== 'text';

/** Whether a column of type `from` becomes `to` by a plain cast (no text to read). */
const isPlainCast = (from: ColumnType, to: string): boolean =>
    (from === 'datetime' && to === 'date') || (from === 'date' && to === 'datetime') || (to === 'text' && ['number', 'date', 'datetime', 'bool'].includes(from));

/** What is wrong with the `decimal` of a target: required where a text is read as a number, else absent. */
function decimalErrors(at: string, from: ColumnType, target: Record<string, unknown>, to: string): string[] {
    const textNumber = to === 'number' && isTextLike(from);
    if (textNumber) return DECIMAL_SIGNS.includes(target.decimal as DecimalSign) ? [] : [`${at}.decimal must be "," or "." (the decimal sign of the column)`];
    return target.decimal === undefined ? [] : [`${at}.decimal is only for reading a text as a number`];
}

/** What is wrong with the `order` of a target: required where a text is read as a date, else absent. */
function orderErrors(at: string, from: ColumnType, target: Record<string, unknown>, to: string): string[] {
    const textDate = (to === 'date' || to === 'datetime') && isTextLike(from);
    if (textDate) return DATE_ORDERS.includes(target.order as DateOrder) ? [] : [`${at}.order must be one of ${DATE_ORDERS.join(', ')} (how a date in digits is written)`];
    return target.order === undefined ? [] : [`${at}.order is only for reading a text as a date`];
}

/** What is wrong with reading a column of type `from` as `target`. */
function targetErrors(name: string, from: ColumnType, target: unknown, where: string): string[] {
    const at = `${where} "${name}"`;
    if (!isObject(target)) return [`${at} must be { to, decimal?, order? }`];
    const out = unknownKeys(target, ['to', 'decimal', 'order'], at);
    const to = String(target.to);
    if (!RETYPE_TARGETS.includes(to)) return [...out, `${at}.to must be one of ${RETYPE_TARGETS.join(', ')}`];
    if (!readsText(from, to) && !isPlainCast(from, to)) out.push(`${at}: a column of ${from === 'any' ? 'mixed values' : from} cannot be read as ${to}`);
    return [...out, ...decimalErrors(at, from, target, to), ...orderErrors(at, from, target, to)];
}

/** The SQL of one column read as its target (`column`: the column's SQL, a quoted name). */
function readSql(column: string, from: ColumnType, target: Target): SqlPart {
    if (target.to === 'text') return { sql: `CAST(${column} AS text)`, params: [] };
    if (!isTextLike(from)) return { sql: `CAST(${column} AS ${target.to === 'date' ? 'date' : 'timestamptz'})`, params: [] };
    if (target.to === 'number') return numberSql(column, target.decimal as DecimalSign);
    if (target.to === 'bool') return boolSql(column);
    return dateSql(column, target.order as DateOrder, target.to === 'datetime');
}

const entriesOf = (body: unknown): Array<[string, Target]> => Object.entries(isObject(body) ? body : {}) as Array<[string, Target]>;

export const retypeStep: StepKind = {
    kind: 'retype',
    check(body, before, ctx) {
        const where = `${ctx.where}.retype`;
        if (!isObject(body) || !Object.keys(body).length || Object.keys(body).length > MAX_COLUMNS) return [`${where} must name 1 to ${MAX_COLUMNS} columns, each with the type to read it as: { "<column>": { "to": "number", "decimal": "," } }`];
        const out: string[] = [];
        for (const [name, target] of Object.entries(body)) {
            const col = columnOf(before, name);
            if (!col) out.push(`${where} names ${JSON.stringify(name)}, not a column at this step`);
            else out.push(...targetErrors(name, col.type, target, where));
        }
        return out;
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = isObject(body) ? body : {};
        return {
            ...b,
            columns: b.columns.map((c) => (Object.hasOwn(o, c.key) ? { ...c, type: String((o[c.key] as Target).to) as ColumnType, how: 'derived' as const, computed: true as const } : c)),
        };
    },
    compile(body, before, from, ctx) {
        const o = isObject(body) ? body : {};
        const params: unknown[] = [];
        const columns = haveOf(ctx, before).filter((k) => isKept(ctx, k));
        const list = columns.map((k) => {
            if (!Object.hasOwn(o, k)) return qi(k);
            const read = readSql(`${qi(from)}.${qi(k)}`, (columnOf(before, k) as { type: ColumnType }).type, o[k] as Target);
            params.push(...read.params);
            return `${read.sql} AS ${qi(k)}`;
        });
        return { sql: `SELECT ${[...CARRIED_COLUMNS.map(qi), ...list].join(', ')} FROM ${qi(from)}`, params, columns };
    },
    needs(_body, before, after) {
        return onlyColumnsOf(before, after);
    },
    passesFilter: () => true,
    effect(body, before, from, _ctx, cap) {
        const read = entriesOf(body).filter(([name, target]) => readsText((columnOf(before, name) as { type: ColumnType }).type, target.to));
        const params: unknown[] = [];
        // Per row: whether the value held something, and what it reads as; counted around it.
        const perRow = read.map(([name, target], i) => {
            const column = `"p".${qi(name)}`;
            const sql = readSql(column, (columnOf(before, name) as { type: ColumnType }).type, target);
            params.push(...sql.params);
            return `${filledSql(column)} AS ${qi(`f${i}`)}, ${sql.sql} AS ${qi(`v${i}`)}`;
        });
        const counts = read.map((_r, i) => `, count(*) FILTER (WHERE ${qi(`f${i}`)} AND ${qi(`v${i}`)} IS NULL) AS ${qi(`u${i}`)}`).join('');
        const rows = cap > 0 ? `(SELECT * FROM ${qi(from)} LIMIT ${Math.trunc(cap) + 1})` : qi(from);
        return {
            sql: `SELECT count(*) AS "rows"${counts} FROM (SELECT 1 AS "one"${perRow.map((p) => `, ${p}`).join('')} FROM ${rows} AS "p") AS "q"`,
            params,
            read(row) {
                const rowsSeen = Number(row.rows ?? 0);
                return {
                    unreadable: Object.fromEntries(read.map(([name], i) => [name, Number(row[`u${i}`] ?? 0)])),
                    capped: cap > 0 && rowsSeen > cap,
                };
            },
        };
    },
};
