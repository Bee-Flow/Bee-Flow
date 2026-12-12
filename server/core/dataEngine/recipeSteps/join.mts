/**
 * `{ join: { table, on: [["<column>", "<field of table>"], …], cardinality: "n:1" | "1:1", fields?: [...], rows? } }`:
 * the columns of one row of another table of the same app (a raw table, a model table or an app
 * table with its own storage) next to each row, matched on a declared pair of keys. `fields` picks
 * the columns it brings (all, by default); a column it brings may not have the name of one there is.
 * The "1" side must be unique on the keys: a refresh checks it first (a guard) and refuses with a
 * sentence when it is not, so a merge never multiplies rows.
 *
 * `rows` answers "which rows do you want to keep?", in four ways (JOIN_ROWS):
 *   all        every row here; a row without a match gets empty columns (the default, a left join)
 *   matched    only the rows here with a match (an inner join)
 *   unmatched  only the rows here without a match: the list to repair (the brought columns are empty)
 *   both       every row here and every row there; a row there without a match here is added, with
 *              empty columns of this side except the keys it matched on (a full join)
 * The effect (`effect`) counts the rows with a match, without one here and without one there, so
 * the person sees the rows of each answer before choosing one.
 *
 * Lineage: the columns there were pass; the columns it brings pass from the other table (a person's
 * value it brings stays personal); the join keys of both sides decide which rows meet (`rowReads`).
 * The rows stay the rows of the first table (their ids are kept), but they now read two tables, so
 * an erase in either empties the model table until its next refresh (modelCopies.mts). With `both`
 * rows of the other table are added (their ids made distinct with the step's number), so the recipe
 * is no longer row-preserving. LAYER: core/, pure.
 */

import { carriedOf, columnOf, columnTypeOf, haveOf, inputRowsSql, isKept, isObject, mergeReads, onlyColumnsOf, qi, readableFields, readsOfColumns, sameFamily, unknownKeys } from './shared.mts';
import type { Column, CompileContext, InputRef, ModelTableRef, Shape, StepKind } from './types.mts';

export const JOIN_CARDINALITIES: readonly string[] = Object.freeze(['n:1', '1:1']);
/** The four answers to "which rows do you want to keep?" (the header). */
export const JOIN_ROWS: readonly string[] = Object.freeze(['all', 'matched', 'unmatched', 'both']);
const MAX_ON = 4;

type Body = Record<string, unknown>;

function brought(body: Body, other: { fields?: Array<{ key?: unknown; type?: unknown }> }): Array<{ key: string; type: unknown }> {
    const all = readableFields(other);
    return Array.isArray(body.fields) ? all.filter((f) => (body.fields as unknown[]).includes(f.key)) : all;
}

const rowsOf = (body: Body): string => (body.rows === undefined ? 'all' : String(body.rows));

/** The pairs of columns a join meets on: 1 to MAX_ON, each [a column here, a field of the other table] of one type. */
function onErrors(on: unknown, before: Shape | null, types: Map<unknown, unknown>, where: string, otherKey: string): string[] {
    const wanted = `["<column>", "<field of ${otherKey}>"]`;
    if (!Array.isArray(on) || on.length < 1 || on.length > MAX_ON) return [`${where} must list 1 to ${MAX_ON} pairs ${wanted}`];
    const fits = (pair: unknown): boolean => Array.isArray(pair) && pair.length === 2 && !!columnOf(before, pair[0]) && types.has(pair[1]);
    if (!on.every(fits)) return [`${where} has a pair that is not ${wanted}`];
    const mixed = (on as unknown[][]).filter((p) => !sameFamily(String(columnOf(before, p[0])?.type), String(columnTypeOf(types.get(p[1])))));
    return mixed.length ? [`${where}: ${mixed.map((p) => `"${String(p[0])}" and "${String(p[1])}"`).join(', ')} hold values of two types`] : [];
}

const pairsOf = (o: Body): string[][] => (o.on as unknown[][]).map((p) => [String(p[0]), String(p[1])]);

/** The rows of the other table a join reads: its keys and the columns it brings. */
function otherRows(o: Body, other: ModelTableRef, ctx: CompileContext): { rows: { sql: string; params: unknown[] }; pairs: string[][]; bring: string[] } {
    const pairs = pairsOf(o);
    const bring = brought(o, other).map((f) => f.key).filter((k) => isKept(ctx, k));
    const read = [...new Set([...pairs.map((p) => p[1]), ...bring])];
    return { rows: inputRowsSql(other, read, ctx.access(other)), pairs, bring };
}

/** The SELECT of a full join (`both`): the rows of the other side without a match come in with their own (prefixed) ids. */
function fullJoinSql(from: string, before: Shape | null, ctx: CompileContext, j: ReturnType<typeof otherRows>): { sql: string; params: unknown[] } {
    const keyOf = new Map(j.pairs.map((p) => [p[0], p[1]]));
    const [id, createdAt, updatedAt, createdBy] = carriedOf('p');
    const carried = [`COALESCE(${id}, CAST(? AS text) || "o"."id") AS "id"`, `COALESCE(${createdAt}, "o"."created_at") AS "created_at"`, `COALESCE(${updatedAt}, "o"."updated_at") AS "updated_at"`, `COALESCE(${createdBy}, "o"."created_by") AS "created_by"`];
    const here = haveOf(ctx, before).map((k) => (keyOf.has(k) ? `COALESCE("p".${qi(k)}, "o".${qi(keyOf.get(k) as string)}) AS ${qi(k)}` : `"p".${qi(k)}`));
    const on = j.pairs.map((p) => `"p".${qi(p[0])} = "o".${qi(p[1])}`).join(' AND ');
    const prefix = `${ctx.where.replace(/[^0-9]/g, '') || 'j'}:`;
    return {
        sql: `SELECT ${[...carried, ...here, ...j.bring.map((k) => `"o".${qi(k)}`)].join(', ')} FROM ${qi(from)} AS "p" FULL JOIN (${j.rows.sql}) AS "o" ON ${on}`,
        params: [prefix, ...j.rows.params],
    };
}

/** A count of at most `cap` rows of a SELECT (0: every row). */
const capped = (select: string, cap: number): string => (cap > 0 ? `(SELECT count(*) FROM (${select} LIMIT ${Math.trunc(cap) + 1}) AS "c")` : `(SELECT count(*) FROM (${select}) AS "c")`);

export const joinStep: StepKind = {
    kind: 'join',
    check(body, before, ctx) {
        const where = `${ctx.where}.join`;
        if (!isObject(body)) return [`${where} must be { table, on, cardinality, fields?, rows? }`];
        const out = unknownKeys(body, ['table', 'on', 'cardinality', 'fields', 'rows'], where);
        const other = ctx.inputTable(body.table);
        if (!other) return [...out, `${where}.table must name a table of this app a recipe can read`];
        if (!JOIN_CARDINALITIES.includes(String(body.cardinality))) out.push(`${where}.cardinality must be one of ${JOIN_CARDINALITIES.join(', ')}`);
        if (!JOIN_ROWS.includes(rowsOf(body))) out.push(`${where}.rows must be one of ${JOIN_ROWS.join(', ')}`);
        const types = new Map(readableFields(other).map((f) => [f.key, f.type]));
        out.push(...onErrors(body.on, before, types, `${where}.on`, other.key));
        if (body.fields !== undefined && (!Array.isArray(body.fields) || body.fields.some((k) => !types.has(k)))) out.push(`${where}.fields must list fields of ${other.key}`);
        for (const f of brought(body, other)) if (columnOf(before, f.key)) out.push(`${where}: "${f.key}" is already a column; pick the fields it brings with "fields"`);
        return out;
    },
    lineage(body, before, ctx) {
        const b = before as Shape;
        const o = body as Body;
        const other = ctx.inputTable(o.table);
        if (!other) return b;
        const pairs = pairsOf(o);
        const keys: InputRef[] = mergeReads(readsOfColumns(b, pairs.map((p) => p[0])), pairs.map((p) => ({ table: other.id, field: p[1] })));
        const added: Column[] = brought(o, other).map((f) => ({ key: f.key, type: columnTypeOf(f.type), reads: [{ table: other.id, field: f.key }], how: 'pass' }));
        const both = rowsOf(o) === 'both';
        // With `both` a key column here holds the other side's key on the rows only that side has.
        const columns = both ? b.columns.map((c) => { const p = pairs.find((x) => x[0] === c.key); return p ? { ...c, reads: mergeReads(c.reads, [{ table: other.id, field: p[1] }]) } : c; }) : b.columns;
        return { ...b, columns: [...columns, ...added], rowReads: mergeReads(b.rowReads, keys), inputs: [...new Set([...b.inputs, other.id])], rowPreserving: b.rowPreserving && !both };
    },
    compile(body, before, from, ctx) {
        const o = body as Body;
        const other = ctx.inputTable(o.table);
        if (!other) throw new Error('join: no table');
        const j = otherRows(o, other, ctx);
        const on = j.pairs.map((p) => `"p".${qi(p[0])} = "o".${qi(p[1])}`).join(' AND ');
        const keys = j.pairs.map((p) => qi(p[1])).join(', ');
        const rows = rowsOf(o);
        const select = `SELECT "p".*${j.bring.map((k) => `, "o".${qi(k)}`).join('')}`;
        const sql = rows === 'both' ? fullJoinSql(from, before, ctx, j)
            : rows === 'matched' ? { sql: `${select} FROM ${qi(from)} AS "p" JOIN (${j.rows.sql}) AS "o" ON ${on}`, params: j.rows.params }
                : { sql: `${select} FROM ${qi(from)} AS "p" LEFT JOIN (${j.rows.sql}) AS "o" ON ${on}${rows === 'unmatched' ? ' WHERE "o"."id" IS NULL' : ''}`, params: j.rows.params };
        return {
            ...sql,
            columns: [...haveOf(ctx, before), ...j.bring],
            guards: [{
                sql: `SELECT count(*) AS n FROM (SELECT 1 FROM (${j.rows.sql}) AS "o" GROUP BY ${keys} HAVING count(*) > 1) AS "d"`,
                params: j.rows.params,
                code: 'join_not_unique',
                message: `A step joins rows of "${String(other.key)}" on keys that more than one of its rows hold, so a row would be counted twice. Join on keys that are unique there.`,
            }],
        };
    },
    needs(body, before, after) {
        // A column it brings has a name no column here has (the check), so `after` names this side's own.
        return onlyColumnsOf(before, [...after, ...pairsOf(body as Body).map((p) => p[0])]);
    },
    passesFilter: (body) => isObject(body) && rowsOf(body) !== 'both',
    effect(body, _before, from, ctx, cap) {
        const o = body as Body;
        const other = ctx.inputTable(o.table);
        if (!other) throw new Error('join: no table');
        const pairs = pairsOf(o);
        const rows = inputRowsSql(other, [...new Set(pairs.map((p) => p[1]))], ctx.access(other));
        const on = pairs.map((p) => `"p".${qi(p[0])} = "o".${qi(p[1])}`).join(' AND ');
        const there = (not: string) => `SELECT 1 FROM ${qi(from)} AS "p" WHERE ${not}EXISTS (SELECT 1 FROM (${rows.sql}) AS "o" WHERE ${on})`;
        const onlyThere = `SELECT 1 FROM (${rows.sql}) AS "o" WHERE NOT EXISTS (SELECT 1 FROM ${qi(from)} AS "p" WHERE ${on})`;
        return {
            sql: `SELECT ${capped(there(''), cap)} AS "matched", ${capped(there('NOT '), cap)} AS "left_only", ${capped(onlyThere, cap)} AS "right_only"`,
            params: [...rows.params, ...rows.params, ...rows.params],
            read(row) {
                const n = (k: string): number => Number(row[k] ?? 0);
                const over = (k: string): boolean => cap > 0 && n(k) > cap;
                const [matched, leftOnly, rightOnly] = ['matched', 'left_only', 'right_only'].map((k) => (over(k) ? cap : n(k)));
                return {
                    matched, leftOnly, rightOnly, capped: ['matched', 'left_only', 'right_only'].some(over),
                    // The rows each answer to "which rows do you want to keep?" leaves (the "1" side is unique: the guard).
                    outcomes: { all: matched + leftOnly, matched, unmatched: leftOnly, both: matched + leftOnly + rightOnly },
                };
            },
        };
    },
};
