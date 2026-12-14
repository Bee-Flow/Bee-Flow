/**
 * What the recipe steps share: reading a body, quoting a name the model gave, and the lineage of
 * the columns a step names. LAYER: core/, pure.
 */

import type { Column, ColumnType, CompileContext, InputRef, Shape } from './types.mts';

export type Obj = Record<string, unknown>;
export const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The key grammar of the data model (vocabulary.js KEY_RE): a column a step makes is named by it. */
export const COLUMN_KEY_RE = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * The system columns every step carries along: the row's id, its two times, and who made it (the
 * row of an app table: its own creator, so a role that reads its own rows there reads them here; a
 * raw table's rows have no creator a viewer is, so NULL). A step that makes new rows (a group) makes
 * them too.
 */
export const CARRIED_COLUMNS: readonly string[] = Object.freeze(['id', 'created_at', 'updated_at', 'created_by']);

/**
 * The SQL of one input table's rows as a step reads them: its carried columns and `fields`, without
 * the rows its source deleted (a raw table), under the reader's access. `idPrefix` makes the ids of a
 * second table distinct (a union).
 */
export function inputRowsSql(input: { key: string; layer?: unknown }, fields: readonly string[], access: { where: string; params: unknown[] }, idPrefix: string | null = null): { sql: string; params: unknown[] } {
    const raw = input.layer === 'raw';
    const id = idPrefix === null ? '"id"' : '(CAST(? AS text) || "id") AS "id"';
    const by = raw ? 'CAST(NULL AS text) AS "created_by"' : '"created_by"';
    const live = raw ? '"_bf_deleted_at" IS NULL AND ' : '';
    return {
        sql: `SELECT ${[id, '"created_at"', '"updated_at"', by, ...fields.map(qi)].join(', ')} FROM ${qi(input.key)} WHERE ${live}(${access.where})`,
        params: [...(idPrefix === null ? [] : [idPrefix]), ...access.params],
    };
}

/** The field types a recipe reads from a table: plain values with a column (no relation, lookup, rollup or computed field). */
const READABLE_TYPES: ReadonlySet<string> = new Set(['text', 'richtext', 'number', 'date', 'datetime', 'bool', 'select', 'multiselect', 'json']);

/** The fields of an input table a recipe reads: those with a plain value in a column of their own. */
export function readableFields(input: { fields?: Array<{ key?: unknown; type?: unknown }> }): Array<{ key: string; type: unknown }> {
    return (Array.isArray(input.fields) ? input.fields : [])
        .filter((f): f is { key: string; type: unknown } => typeof f.key === 'string' && READABLE_TYPES.has(String(f.type ?? 'text')));
}

/** The keys of readableFields. */
export function columnKeysOf(input: { fields?: Array<{ key?: unknown; type?: unknown }> }): string[] {
    return readableFields(input).map((f) => f.key);
}

/** Two column types that compare as equals (a join key, a union column). */
export function sameFamily(a: string, b: string): boolean {
    if (a === 'any' || b === 'any') return true;
    const f = (t: string): string => (t === 'richtext' || t === 'select' ? 'text' : t === 'datetime' ? 'date' : t);
    return f(a) === f(b);
}

/** A quoted identifier. Every name reaching SQL here came from the model, and is quoted all the same. */
export function qi(name: string): string {
    return `"${String(name).replace(/"/g, '""')}"`;
}

export function unknownKeys(value: Obj, allowed: readonly string[], where: string): string[] {
    const extra = Object.keys(value).filter((k) => !allowed.includes(k));
    return extra.length ? [`${where} has unknown keys: ${extra.join(', ')}`] : [];
}

export function columnOf(shape: Shape | null, key: unknown): Column | null {
    if (!shape || typeof key !== 'string') return null;
    return shape.columns.find((c) => c.key === key) ?? null;
}

/** Every input column `refs` read, each once, in order. */
export function mergeReads(...lists: ReadonlyArray<readonly InputRef[]>): InputRef[] {
    const out: InputRef[] = [];
    for (const list of lists) {
        for (const r of list) if (!out.some((o) => o.table === r.table && o.field === r.field)) out.push({ table: r.table, field: r.field });
    }
    return out;
}

/** The type a field of a table has as a column (an unknown type reads as text). */
export function columnTypeOf(type: unknown): ColumnType {
    const known: readonly string[] = ['text', 'richtext', 'number', 'date', 'datetime', 'bool', 'select', 'multiselect', 'json'];
    return typeof type === 'string' && known.includes(type) ? type as ColumnType : 'text';
}

/** A list of 1..max distinct column names of `shape`; the sentences of what is wrong with it. */
export function columnListErrors(list: unknown, shape: Shape | null, max: number, where: string): string[] {
    if (!Array.isArray(list) || list.length < 1 || list.length > max) return [`${where} must list 1 to ${max} columns`];
    const bad = list.filter((k) => !columnOf(shape, k));
    if (bad.length) return [`${where} names ${bad.map((k) => JSON.stringify(k)).join(', ')}, not a column at this step`];
    return new Set(list).size === list.length ? [] : [`${where} names a column twice`];
}

/** The input columns a list of columns of `shape` reads. */
export function readsOfColumns(shape: Shape | null, keys: readonly unknown[]): InputRef[] {
    return mergeReads(...keys.map((k) => columnOf(shape, k)?.reads ?? []));
}

/** The keys of the columns of a shape. */
export const keysOf = (shape: Shape | null): string[] => (shape?.columns ?? []).map((col) => col.key);

/** The columns the CTE before a step carries: what the compile plan says, else every column of the shape. */
export function haveOf(ctx: Pick<CompileContext, 'have'>, before: Shape | null): string[] {
    const all = keysOf(before);
    return ctx.have ? all.filter((k) => (ctx.have as ReadonlySet<string>).has(k)) : all;
}

/** Whether a later step or the output reads a column this step makes (column pruning; no plan: yes). */
export function isKept(ctx: Pick<CompileContext, 'keep'>, name: string): boolean {
    return !ctx.keep || ctx.keep.has(name);
}

/** The system columns of the CTE `alias` as a SELECT list. */
export function carriedOf(alias: string): string[] {
    return CARRIED_COLUMNS.map((c) => `${qi(alias)}.${qi(c)}`);
}

/** The names a new column may have: the key grammar, and not a system column. */
export function isNewColumnName(name: unknown): name is string {
    return typeof name === 'string' && COLUMN_KEY_RE.test(name) && !CARRIED_COLUMNS.includes(name);
}

/** The names in `names` that are columns of `before` (a needs answer holds only columns that are there). */
export function onlyColumnsOf(before: Shape, names: Iterable<string>): Set<string> {
    const there = new Set(keysOf(before));
    return new Set([...names].filter((k) => there.has(k)));
}

/** Two lists of input columns that are the same. */
export function sameReads(a: readonly InputRef[], b: readonly InputRef[]): boolean {
    return a.length === b.length && a.every((r) => b.some((o) => o.table === r.table && o.field === r.field));
}
