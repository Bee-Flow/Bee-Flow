/**
 * Text matching for the filter tree (queryCompilerFilter.mts): the LIKE
 * helpers every text operator shares, the `search` operator, and the one fixed
 * search group of a read. A field marked `fulltext: true` is searched through
 * its full-text index (dataModel/fulltext.mts); any other field through a
 * LIKE per word, which finds the same rows, only slower and also inside words.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type Field = { id?: string; key?: string; type?: string; subtype?: string; fulltext?: boolean; computed?: { stored?: boolean } };
export type TableMeta = { id?: string; key?: string; fields?: Field[] };
export type FieldMap = Map<string, Field>;
export type Out = { sql: string[]; params: unknown[] };
export type Clause = Record<string, unknown>;

/** The column a clause names, and the table and field behind it (no field for a system column). */
export type Target = { tableMeta: TableMeta; field: Field | undefined; name: string; requireSearchWords?: boolean };

/** One operator: append its SQL and its bound values to `out`. */
export type OpEmitter = (col: string, filter: Clause, out: Out, dialect: string, target: Target) => void;

const core = nodeRequire('./queryCompilerCore') as {
    MAX_FILTERS: number;
    CompileError: new (message: string) => Error;
    resolveColumn(tableMeta: TableMeta, fieldName: unknown, fm?: FieldMap): string;
};
const { pgType } = nodeRequire('./dataModel/ddl') as { pgType(field: Field): string };
const { fulltextWhere, searchTerms, likeSearchWords } = nodeRequire('./dataModel/fulltext.mts') as typeof import('./dataModel/fulltext.mts');
const { isColumnlessLinkField } = nodeRequire('./dataModel/linkedFields') as { isColumnlessLinkField(f: unknown): boolean };
const { isSensitive } = nodeRequire('../../stores/lib/sensitiveFieldModel.mts') as typeof import('../../stores/lib/sensitiveFieldModel.mts');

const { CompileError, resolveColumn } = core;

// Escape LIKE metacharacters so a `contains`/`startsWith` value can't smuggle
// `%`/`_` wildcards. Paired with `ESCAPE '\'` in the emitted SQL.
export function likeEscape(v: unknown): string {
    return String(v == null ? '' : v).replace(/[\\%_]/g, (c) => '\\' + c);
}

/** SQLite LIKE is ASCII-case-insensitive; pg ILIKE preserves that. */
export const likeOf = (dialect: string): string => (dialect === 'pg' ? 'ILIKE' : 'LIKE');

/** System columns that are not TEXT on Postgres (ddl.js: TIMESTAMPTZ). */
const PG_TIMESTAMP_COLUMNS = new Set(['created_at', 'updated_at']);

/**
 * The column as text for a LIKE: Postgres has no ILIKE for a number, date or
 * boolean column (42883), so such a column is cast; SQLite matches it through
 * type affinity and keeps the bare column.
 */
export function textOf(col: string, target: Target, dialect: string): string {
    if (dialect !== 'pg') return col;
    const isText = target.field ? pgType(target.field) === 'TEXT' : !PG_TIMESTAMP_COLUMNS.has(target.name);
    return isText ? col : `${col}::text`;
}

/**
 * The full-text index of a field, when it has one: a text or richtext field
 * marked `fulltext: true` of a table with ids (the index is named off them,
 * dataModel/fulltext.mts). Null: read the column itself.
 */
function fulltextTarget(target: Target): { tableId: string; fieldId: string } | null {
    const { tableMeta, field } = target;
    if (!field || field.fulltext !== true) return null;
    if (field.type !== 'text' && field.type !== 'richtext') return null;
    if (typeof tableMeta.id !== 'string' || !tableMeta.id || typeof field.id !== 'string' || !field.id) return null;
    return { tableId: tableMeta.id, fieldId: field.id };
}

/** The rows that match no filter at all: a search without a word. */
const NO_FILTER = '1=1';

const engineOf = (dialect: string): 'pg' | 'sqlite' => (dialect === 'pg' ? 'pg' : 'sqlite');

/**
 * `{ field, op: 'search', value }`: the rows whose field holds every word of
 * the value. Through the full-text index when the field has one (each word a
 * prefix), else each word as a contains, ANDed. A value without a word
 * filters nothing, or is refused where the caller asked (bulk writes).
 */
export const emitSearch: OpEmitter = (col, filter, out, dialect, target) => {
    const value = filter.value;
    if (value !== null && value !== undefined && typeof value === 'object') throw new CompileError('search needs a text value');
    const terms = searchTerms(value);
    if (!terms.length) {
        if (target.requireSearchWords) throw new CompileError(`a search filter on "${target.name}" needs at least one word here`);
        out.sql.push(NO_FILTER);
        return;
    }
    const ft = fulltextTarget(target);
    if (ft) {
        const where = fulltextWhere({ ...ft, column: col, value, dialect: engineOf(dialect) });
        out.sql.push(where ? where.sql : NO_FILTER);
        if (where) out.params.push(...where.params);
        return;
    }
    // The words as typed where case matters to LIKE (fulltext.mts likeSearchWords).
    const typed = likeSearchWords(value);
    const words = typed.length ? typed : terms;
    const like = `${textOf(col, target, dialect)} ${likeOf(dialect)} ? ESCAPE '\\'`;
    out.sql.push(words.length > 1 ? `(${words.map(() => like).join(' AND ')})` : like);
    for (const t of words) out.params.push('%' + likeEscape(t) + '%');
};

/**
 * ONE fixed extra group: "this word appears somewhere in the row".
 *
 * It is a named, server-built shape rather than a nested filter group. The
 * descriptor stays closed — every column still goes through resolveColumn
 * and the value is still a bound parameter — and the search ANDs with
 * whatever the filters said instead of joining their combinator, so a
 * `match:'any'` filter set cannot widen the search or the other way round.
 * Returns the clause, or null when no search was asked for; the values are
 * appended to `params`.
 */
export function compileSearch(tableMeta: TableMeta, fm: FieldMap, search: unknown, dialect: string, params: unknown[]): string | null {
    if (!search || typeof search !== 'object') return null;
    const spec = search as Clause;
    const value = spec.value;
    const fields: unknown[] = Array.isArray(spec.fields) ? spec.fields : [];
    if (typeof value !== 'string' || !value) throw new CompileError('search needs a non-empty string');
    if (!fields.length) throw new CompileError('search needs at least one column to look in');
    if (fields.length > core.MAX_FILTERS) throw new CompileError(`search spans at most ${core.MAX_FILTERS} columns`);
    // A sensitive column holds ciphertext: a word is never found in it, so it is left out of the search.
    const readable = fields.filter((f) => typeof f !== 'string' || !isSensitive(fm.get(f) as Parameters<typeof isSensitive>[0]));
    if (!readable.length) return dialect === 'pg' ? 'FALSE' : '0';
    const columns = searchableFields(readable, fm).map((f) => ({ col: resolveColumn(tableMeta, f, fm), target: { tableMeta, field: fm.get(f as string), name: f as string } }));
    const indexed = compileIndexedSearch(columns, value, dialect, params);
    if (indexed !== null) return indexed;
    const like = likeOf(dialect);
    const parts: string[] = [];
    for (const { col, target } of columns) {
        parts.push(`${textOf(col, target, dialect)} ${like} ? ESCAPE '\\'`);
        params.push('%' + likeEscape(value) + '%');
    }
    return `(${parts.join(' OR ')})`;
}

/** A known field without a column of its own: read-time computed, lookup, rollup, many relation. */
function hasNoColumn(field: Field | undefined): boolean {
    if (!field) return false;
    if (field.type === 'computed') return !(field.computed && field.computed.stored === true);
    return isColumnlessLinkField(field);
}

/**
 * The search fields with a column. A search box hands every text column it
 * shows, a computed or lookup one too: those are left out rather than failing
 * the read. When none is left, all of them stay, so resolveColumn names the
 * first one it refuses; an unknown name is never left out.
 */
function searchableFields(fields: unknown[], fm: FieldMap): unknown[] {
    const usable = fields.filter((f) => typeof f !== 'string' || !hasNoColumn(fm.get(f)));
    return usable.length ? usable : fields;
}

/**
 * The search group through the full-text indexes: only when EVERY searched
 * field has one and the value has a word. Each field holds every word, the
 * fields OR each other. Null: the caller keeps the contains it always had.
 */
function compileIndexedSearch(columns: Array<{ col: string; target: Target }>, value: string, dialect: string, params: unknown[]): string | null {
    const targets = columns.map((c) => fulltextTarget(c.target));
    if (targets.some((t) => t === null)) return null;
    const parts: string[] = [];
    const bound: unknown[] = [];
    for (let i = 0; i < columns.length; i++) {
        const where = fulltextWhere({ ...(targets[i] as { tableId: string; fieldId: string }), column: columns[i].col, value, dialect: engineOf(dialect) });
        if (!where) return null;
        parts.push(where.sql);
        bound.push(...where.params);
    }
    params.push(...bound);
    return `(${parts.join(' OR ')})`;
}
