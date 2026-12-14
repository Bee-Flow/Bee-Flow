/**
 * `{ group: { by: ["<column>", …], aggregates: { "<new column>": "<fn>(<column>)", … } } }`: one row
 * per value of the `by` columns, with an aggregate per new column: sum, avg, min, max, count,
 * countDistinct (count() without a column counts the rows).
 *
 * Lineage: a `by` column passes as a group key; an aggregate reads its column and names its
 * function (`agg`): a group key or an aggregate other than a count over a person's column carries
 * that person's value; a count does not. The rows are no longer rows of an input table: each gets an
 * id from its group's values, keyed: HMAC-SHA256 with the table's own secret (the compiler's
 * `rowIdKey`, appStudio/warehouse/rawRows.mts groupRowIdKey), bound as a value. The same group
 * keeps its id from one refresh to the next, the same values in another table get another id, and
 * an id tells nothing of the values without the server's key (an id goes out where the group column
 * itself is masked or hidden). A grouped table filled before the ids were keyed gets keyed ids at
 * its next refresh, which rebuilds the whole table. An erase empties the model table until its next
 * refresh, which rebuilds it without the person. LAYER: core/, pure.
 */

import { createHash } from 'node:crypto';

import { parseExpr } from '../exprTree.mts';
import { CARRIED_COLUMNS, COLUMN_KEY_RE, columnListErrors, columnOf, isObject, onlyColumnsOf, qi, unknownKeys } from './shared.mts';
import type { Column, ColumnType, Shape, StepKind } from './types.mts';

export const GROUP_FUNCTIONS: readonly string[] = Object.freeze(['sum', 'avg', 'min', 'max', 'count', 'countDistinct']);
const MAX_BY = 8;
const MAX_AGGREGATES = 50;
const AGG_FUNCTIONS = Object.freeze(Object.fromEntries(GROUP_FUNCTIONS.map((f) => [f.toLowerCase(), Object.freeze({ min: f === 'count' ? 0 : 1, max: 1 })])));

/** An aggregate text, read by the one parser (exprTree.mts), as its function and column, or null. */
export function parseAggregate(text: unknown): { fn: string; column: string | null } | null {
    const p = parseExpr(text, { functions: AGG_FUNCTIONS, maxLength: 200 });
    if (!p.ok || p.node.k !== 'call') return null;
    const fn = GROUP_FUNCTIONS.find((f) => f.toLowerCase() === (p.node as { fn: string }).fn) ?? null;
    const arg = p.node.args[0];
    if (!fn || (arg !== undefined && (arg.k !== 'ref' || arg.path.length !== 1))) return null;
    return { fn, column: arg ? arg.path[0] : null };
}

/** What is wrong with one aggregate `key: text` over the columns `before`. */
function aggregateErrors(key: string, text: unknown, by: unknown, before: Shape | null, where: string): string[] {
    const out: string[] = [];
    const a = parseAggregate(text);
    if (!COLUMN_KEY_RE.test(key) || CARRIED_COLUMNS.includes(key) || (Array.isArray(by) && by.includes(key))) out.push(`${where}.aggregates: "${key}" is not a new column name`);
    if (!a) out.push(`${where}.aggregates "${key}" must be one of ${GROUP_FUNCTIONS.map((f) => `${f}(<column>)`).join(', ')}`);
    else if (a.column === null ? a.fn !== 'count' : !columnOf(before, a.column)) out.push(`${where}.aggregates "${key}" reads no column at this step`);
    else if ((a.fn === 'sum' || a.fn === 'avg') && !['number', 'any'].includes(String(columnOf(before, a.column as string)?.type))) out.push(`${where}.aggregates "${key}": ${a.fn}() takes a column of numbers`);
    return out;
}

export const groupStep: StepKind = {
    kind: 'group',
    check(body, before, ctx) {
        const where = `${ctx.where}.group`;
        if (!isObject(body)) return [`${where} must be { by: [ … ], aggregates: { … } }`];
        const out = [...unknownKeys(body, ['by', 'aggregates'], where), ...columnListErrors(body.by, before, MAX_BY, `${where}.by`)];
        const aggs = isObject(body.aggregates) ? Object.entries(body.aggregates) : null;
        if (!aggs || aggs.length > MAX_AGGREGATES) return [...out, `${where}.aggregates must name 0 to ${MAX_AGGREGATES} new columns`];
        for (const [key, text] of aggs) out.push(...aggregateErrors(key, text, body.by, before, where));
        return out;
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = body as { by: string[]; aggregates: Record<string, string> };
        const keys: Column[] = o.by.map((k) => ({ ...(columnOf(b, k) as Column), how: 'group_key' }));
        const aggs: Column[] = Object.entries(o.aggregates).map(([key, text]) => {
            const a = parseAggregate(text) as { fn: string; column: string | null };
            const col = a.column ? columnOf(b, a.column) : null;
            const type: ColumnType = (a.fn === 'min' || a.fn === 'max') && col ? col.type : 'number';
            return { key, type, reads: col ? [...col.reads] : [], how: 'aggregate', agg: a.fn, ...(col?.computed ? { computed: true as const } : {}) };
        });
        return { ...b, columns: [...keys, ...aggs], rowPreserving: false };
    },
    compile(body, _before, from, ctx) {
        const o = body as { by: string[]; aggregates: Record<string, string> };
        const by = o.by.map(qi);
        const aggs = Object.entries(o.aggregates).map(([key, text]) => `${aggregateSql(parseAggregate(text) as { fn: string; column: string | null })} AS ${qi(key)}`);
        const key = ctx.rowIdKey?.();
        if (!key) throw new Error('group: the ids of its rows need the secret of the table (rowIdKey).');
        // The id of a group: the keyed digest of its values (the header), the same at every refresh of this table.
        const id = keyedIdSql('gr_', by, key);
        return {
            sql: `SELECT ${[`${id.sql} AS "id"`, 'NOW() AS "created_at"', 'NOW() AS "updated_at"', 'CAST(NULL AS text) AS "created_by"', ...by, ...aggs].join(', ')} FROM ${qi(from)} GROUP BY ${by.join(', ')}`,
            params: id.params,
            columns: [...o.by, ...Object.keys(o.aggregates)],
        };
    },
    needs(body, before) {
        const o = body as { by: string[]; aggregates: Record<string, string> };
        const read = Object.values(o.aggregates).map((text) => parseAggregate(text)?.column).filter((c): c is string => !!c);
        return onlyColumnsOf(before, [...o.by, ...read]);
    },
};

/**
 * The inner and outer pads of HMAC-SHA256 (RFC 2104) for a key given as hex, as hex: what the SQL
 * of a group's id binds, so the statement computes sha256(outer || sha256(inner || values)).
 */
export function hmacPads(keyHex: string): { inner: string; outer: string } {
    const raw = Buffer.from(keyHex, 'hex');
    const block = Buffer.alloc(64);
    (raw.length > 64 ? createHash('sha256').update(raw).digest() : raw).copy(block);
    const xor = (pad: number): string => Buffer.from(block.map((b) => b ^ pad)).toString('hex');
    return { inner: xor(0x36), outer: xor(0x5c) };
}

/**
 * The keyed id of a row made from the values `cols` (SQL expressions over one row): `prefix` and the
 * first 32 hex characters of HMAC-SHA256 of the JSON list of the values, with the table's secret
 * (`keyHex`). The one definition of the ids a group (`gr_`) and a table of things (`en_`) give their
 * rows, so a refresh in parts (recipeIncremental.mts) computes the id of the row a source row belongs to.
 */
export function keyedIdSql(prefix: 'gr_' | 'en_' | 'dd_', cols: readonly string[], keyHex: string): { sql: string; params: string[] } {
    const pads = hmacPads(keyHex);
    const values = `convert_to(CAST(json_build_array(${cols.join(', ')}) AS text), 'UTF8')`;
    // The prefix is one of three fixed words of this module, never a text of the recipe.
    return { sql: `('${prefix}' || left(encode(sha256(decode(?, 'hex') || sha256(decode(?, 'hex') || ${values})), 'hex'), 32))`, params: [pads.outer, pads.inner] };
}

/** The SQL of one aggregate over a column of the step before (the column came from the model). */
function aggregateSql(a: { fn: string; column: string | null }): string {
    const col = a.column === null ? null : qi(a.column);
    switch (a.fn) {
        case 'count': return col === null ? 'count(*)' : `count(${col})`;
        case 'countDistinct': return `count(DISTINCT ${col as string})`;
        case 'sum': return `sum(${col as string})`;
        case 'avg': return `avg(${col as string})`;
        case 'min': return `min(${col as string})`;
        default: return `max(${col as string})`;
    }
}
