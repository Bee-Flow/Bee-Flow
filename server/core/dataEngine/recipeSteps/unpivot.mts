/**
 * `{ unpivot: { columns: ["jan", …], name: "month", value: "budget", year?: 2026 } }`: columns turned
 * into rows. A budget sheet with a row per cost centre and the columns jan to dec becomes one row per
 * cost centre per month: 4 rows become 48. `name` is the new column that says which column a row came
 * from, `value` the new column with its value. With `year`, every column is a month (its name starts
 * with a month name in Dutch or English: jan, feb, mrt, mar, …, okt, oct, …) and `name` holds the
 * first day of that month in that year, a date; without it, `name` holds the column's name, a text.
 *
 * The columns must hold values of one kind (all numbers, all texts, …). A row is made for every
 * column, also when its value is empty, so the count of rows is the rows before times the columns.
 *
 * Lineage: the other columns pass; `value` reads every column it was made from (a value turned from
 * twelve month columns reads all twelve); `name` reads none (it is the name of a column, written in
 * the step). The rows are new rows (an id per row and column), so the recipe is no longer
 * row-preserving. LAYER: core/, pure.
 */

import { MONTH_NAMES } from './readValues.mts';
import { columnListErrors, columnOf, haveOf, isKept, isNewColumnName, isObject, mergeReads, onlyColumnsOf, qi, unknownKeys } from './shared.mts';
import type { Column, ColumnType, Shape, StepKind } from './types.mts';

const MAX_COLUMNS = 60;

type Body = { columns: string[]; name: string; value: string; year?: number };

/** The month a column name starts with (its letters up to the first other character), or null. */
export function monthOfColumn(name: string): number | null {
    let letters = '';
    for (const ch of name) {
        if (ch < 'a' || ch > 'z') break;
        letters += ch;
    }
    return Object.hasOwn(MONTH_NAMES, letters) ? MONTH_NAMES[letters] : null;
}

/** The kind of values a column holds, for "one kind". */
const familyOf = (t: ColumnType): string => (t === 'richtext' || t === 'select' ? 'text' : t);

/** The Postgres type the values of a family are cast to, so every row of the step has the same type. */
const PG_TYPES: Readonly<Record<string, string>> = Object.freeze({ number: 'numeric', text: 'text', date: 'date', datetime: 'timestamptz', bool: 'boolean' });

function nameErrors(o: Record<string, unknown>, before: Shape | null, where: string): string[] {
    const out: string[] = [];
    const listed = Array.isArray(o.columns) ? o.columns : [];
    const stays = (before?.columns ?? []).filter((c) => !listed.includes(c.key)).map((c) => c.key);
    for (const k of ['name', 'value'] as const) {
        if (!isNewColumnName(o[k])) out.push(`${where}.${k} must be a new column name (lower case letters, digits and _, starting with a letter)`);
        else if (stays.includes(o[k] as string)) out.push(`${where}.${k}: "${String(o[k])}" is already a column`);
    }
    if (o.name === o.value) out.push(`${where}: name and value must be two different columns`);
    return out;
}

export const unpivotStep: StepKind = {
    kind: 'unpivot',
    check(body, before, ctx) {
        const where = `${ctx.where}.unpivot`;
        if (!isObject(body)) return [`${where} must be { columns: [ … ], name, value, year? }`];
        const out = [...unknownKeys(body, ['columns', 'name', 'value', 'year'], where), ...columnListErrors(body.columns, before, MAX_COLUMNS, `${where}.columns`), ...nameErrors(body, before, where)];
        if (out.length) return out;
        const cols = (body.columns as string[]).map((k) => columnOf(before, k) as Column);
        if (cols.length < 2) out.push(`${where}.columns must list at least 2 columns`);
        const families = new Set(cols.map((c) => familyOf(c.type)));
        if (families.size > 1 || !Object.hasOwn(PG_TYPES, [...families][0])) out.push(`${where}.columns must hold values of one kind (all numbers, all texts, all dates or all yes/no)`);
        if (body.year !== undefined) {
            if (!Number.isInteger(body.year) || (body.year as number) < 1 || (body.year as number) > 9999) out.push(`${where}.year must be a whole year from 1 to 9999`);
            const notMonths = cols.filter((c) => monthOfColumn(c.key) === null).map((c) => c.key);
            if (notMonths.length) out.push(`${where}: ${notMonths.join(', ')} ${notMonths.length > 1 ? 'are' : 'is'} not a month; with a year every column is a month (jan … dec)`);
        }
        return out;
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = body as Body;
        const cols = o.columns.map((k) => columnOf(b, k) as Column);
        const rest = b.columns.filter((c) => !o.columns.includes(c.key));
        const name: Column = { key: o.name, type: o.year === undefined ? 'text' : 'date', reads: [], how: 'derived' };
        const value: Column = { key: o.value, type: cols[0].type, reads: mergeReads(...cols.map((c) => c.reads)), how: 'pass', ...(cols.some((c) => c.computed) ? { computed: true as const } : {}) };
        return { ...b, columns: [...rest, name, value], rowPreserving: false };
    },
    compile(body, before, from, ctx) {
        const o = body as Body;
        const cast = PG_TYPES[familyOf((columnOf(before, o.columns[0]) as Column).type)];
        const params: unknown[] = [];
        const rows = o.columns.map((k) => {
            const month = monthOfColumn(k);
            params.push(k, o.year === undefined ? k : `${String(o.year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`);
            return `(CAST(? AS text), CAST(? AS ${o.year === undefined ? 'text' : 'date'}), CAST("p".${qi(k)} AS ${cast}))`;
        });
        const rest = haveOf(ctx, before).filter((k) => !o.columns.includes(k) && isKept(ctx, k));
        const made = [...(isKept(ctx, o.name) ? [`"u"."n" AS ${qi(o.name)}`] : []), ...(isKept(ctx, o.value) ? [`"u"."v" AS ${qi(o.value)}`] : [])];
        // The id of a new row: the id of its row and the name of its column, so a refresh keeps it.
        const carried = [`("p"."id" || ':' || "u"."k") AS "id"`, '"p"."created_at"', '"p"."updated_at"', '"p"."created_by"'];
        return {
            sql: `SELECT ${[...carried, ...rest.map((k) => `"p".${qi(k)}`), ...made].join(', ')} FROM ${qi(from)} AS "p" CROSS JOIN LATERAL (VALUES ${rows.join(', ')}) AS "u"("k", "n", "v")`,
            params,
            columns: [...rest, ...[o.name, o.value].filter((k) => isKept(ctx, k))],
        };
    },
    needs(body, before, after) {
        const o = body as Body;
        return onlyColumnsOf(before, [...[...after].filter((k) => k !== o.name && k !== o.value), ...o.columns]);
    },
    passesFilter: () => true,
};
