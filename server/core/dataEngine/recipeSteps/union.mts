/**
 * `{ union: { table, columns?: { "<column here>": "<column there>" | null }, values?: { "<column here>": "<text>" } } }`:
 * the rows of another table of the same app (a raw table, a model table or an app table with its
 * own storage) below these. Every column there is now takes, in the other table's rows:
 *
 *   the column of the same name there (without `columns` and `values`: only an equal shape)
 *   `columns`  the column named there instead (two systems name a customer number differently), or
 *              null: empty in those rows
 *   `values`   a fixed text, for a text column only (which system a row comes from); bound, never SQL
 *
 * A column there has the same type as the column here; the columns it has beyond those are left out.
 *
 * Lineage: every column reads its own column here and the one it takes there (none for an empty one
 * or a fixed text); the rows come from two tables (their ids are made distinct with the step's
 * number), so the recipe is no longer row-preserving: an erase empties the model table until its
 * next refresh. LAYER: core/, pure.
 */

import { columnTypeOf, haveOf, inputRowsSql, isKept, isObject, mergeReads, onlyColumnsOf, qi, readableFields, unknownKeys } from './shared.mts';
import type { Column, Shape, StepKind } from './types.mts';

const MAX_TEXT = 200;

type Body = { table: unknown; columns?: Record<string, string | null>; values?: Record<string, string> };
/** What a column here takes in the other table's rows. */
type Taken = { kind: 'column'; name: string } | { kind: 'empty' } | { kind: 'value'; value: string };

function takenOf(body: Body, key: string): Taken {
    if (isObject(body.values) && Object.hasOwn(body.values, key)) return { kind: 'value', value: String(body.values[key]) };
    if (isObject(body.columns) && Object.hasOwn(body.columns, key)) {
        const there = body.columns[key];
        return there === null ? { kind: 'empty' } : { kind: 'column', name: String(there) };
    }
    return { kind: 'column', name: key };
}

/** What is wrong with one entry of `columns` or `values`, or null. */
function entryError(part: 'columns' | 'values', k: string, v: unknown, here: ReadonlySet<string>, where: string): string | null {
    if (!here.has(k)) return `${where}.${part} names ${JSON.stringify(k)}, not a column at this step`;
    if (part === 'columns' && v !== null && typeof v !== 'string') return `${where}.columns.${k} must name a column there, or be null`;
    if (part === 'values' && (typeof v !== 'string' || v.length > MAX_TEXT)) return `${where}.values.${k} must be a text of at most ${MAX_TEXT} characters`;
    return null;
}

/** The sentences of what is wrong with `columns` and `values` themselves. */
function mapErrors(body: Record<string, unknown>, before: Shape | null, where: string): string[] {
    const out: string[] = [];
    const here = new Set((before?.columns ?? []).map((c) => c.key));
    for (const part of ['columns', 'values'] as const) {
        const map = body[part];
        if (map === undefined) continue;
        if (!isObject(map)) { out.push(`${where}.${part} must be an object from a column here to ${part === 'columns' ? 'a column there or null' : 'a text'}`); continue; }
        for (const [k, v] of Object.entries(map)) {
            const wrong = entryError(part, k, v, here, where);
            if (wrong) out.push(wrong);
        }
    }
    if (isObject(body.columns) && isObject(body.values)) {
        const both = Object.keys(body.values).filter((k) => Object.hasOwn(body.columns as object, k));
        if (both.length) out.push(`${where} names ${both.join(', ')} in both columns and values`);
    }
    return out;
}

export const unionStep: StepKind = {
    kind: 'union',
    check(body, before, ctx) {
        const where = `${ctx.where}.union`;
        if (!isObject(body)) return [`${where} must be { table }`];
        const out = [...unknownKeys(body, ['table', 'columns', 'values'], where), ...mapErrors(body, before, where)];
        const other = ctx.inputTable(body.table);
        if (!other) return [...out, `${where}.table must name a table of this app a recipe can read`];
        if (out.length) return out;
        const types = new Map(readableFields(other).map((f) => [f.key, columnTypeOf(f.type)]));
        const missing = (before?.columns ?? []).filter((c) => {
            const taken = takenOf(body as Body, c.key);
            if (taken.kind === 'empty') return false;
            if (taken.kind === 'value') return c.type !== 'text';
            return types.get(taken.name) !== c.type;
        }).map((c) => c.key);
        if (missing.length) out.push(`${where}: ${other.key} has no column of the same type for ${missing.join(', ')}`);
        return out;
    },
    lineage(body, before, ctx) {
        const b = before as Shape;
        const other = ctx.inputTable((body as Body).table);
        if (!other) return b;
        const read = (c: Column): Column => {
            const taken = takenOf(body as Body, c.key);
            return taken.kind === 'column' ? { ...c, reads: mergeReads(c.reads, [{ table: other.id, field: taken.name }]) } : c;
        };
        return {
            ...b,
            columns: b.columns.map(read),
            inputs: [...new Set([...b.inputs, other.id])],
            rowPreserving: false,
        };
    },
    compile(body, before, from, ctx) {
        const other = ctx.inputTable((body as Body).table);
        if (!other) throw new Error('union: no table');
        // Both arms carry the same columns: the ones there are that a later step or the output reads.
        const cols = haveOf(ctx, before).filter((k) => isKept(ctx, k));
        const carried = ['"id"', '"created_at"', '"updated_at"', '"created_by"'];
        const taken = cols.map((k) => [k, takenOf(body as Body, k)] as const);
        const plain = taken.every(([k, x]) => x.kind === 'column' && x.name === k);
        const prefix = `${ctx.where.replace(/[^0-9]/g, '') || 'u'}:`;
        if (plain) {
            const rows = inputRowsSql(other, cols, ctx.access(other), prefix);
            return { sql: `SELECT ${[...carried, ...cols.map(qi)].join(', ')} FROM ${qi(from)} UNION ALL ${rows.sql}`, params: rows.params, columns: cols };
        }
        // The other table's rows read the columns they take, then each column here is one of those, empty or a bound text.
        const reads = [...new Set(taken.flatMap(([, x]) => (x.kind === 'column' ? [x.name] : [])))];
        const rows = inputRowsSql(other, reads, ctx.access(other), prefix);
        const values: unknown[] = [];
        const exprs = taken.map(([k, x]) => {
            if (x.kind === 'column') return `"o".${qi(x.name)} AS ${qi(k)}`;
            if (x.kind === 'empty') return `NULL AS ${qi(k)}`;
            values.push(x.value);
            return `CAST(? AS text) AS ${qi(k)}`;
        });
        const arm = `SELECT ${[...carried.map((c) => `"o".${c}`), ...exprs].join(', ')} FROM (${rows.sql}) AS "o"`;
        return { sql: `SELECT ${[...carried, ...cols.map(qi)].join(', ')} FROM ${qi(from)} UNION ALL ${arm}`, params: [...values, ...rows.params], columns: cols };
    },
    needs(_body, before, after) {
        return onlyColumnsOf(before, after);
    },
};
