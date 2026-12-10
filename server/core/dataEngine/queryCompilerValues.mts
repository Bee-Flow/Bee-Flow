/**
 * The values a text column holds that look like some words: what a model asks
 * before it filters, so it filters on a value that is really stored ("FL", not
 * "Florida"). One query per column:
 *
 *   SELECT <col> AS "value", COUNT(*) AS "n" FROM "<table>"
 *    WHERE (<access>) AND <filters> AND <col> IS NOT NULL
 *      AND (<col> ILIKE ? OR <col> ILIKE ? …)
 *    GROUP BY <col> ORDER BY "n" DESC LIMIT ?
 *
 * Postgres with pg_trgm (its schema handed over by the caller, `trigram`) also
 * matches a value that only looks like a term (a typo, another spelling) and
 * ranks by the best word similarity first. Without it Postgres matches ILIKE,
 * SQLite LIKE (ASCII case-insensitive). The column comes from the model and is
 * quoted, every term is a bound value, and the access predicate is ANDed first
 * like in every other read of this compiler.
 */

import { createRequire } from 'node:module';
import { compileWhere } from './queryCompilerFilter.mts';
import { likeEscape, likeOf, textOf } from './queryCompilerSearch.mts';
import { scopeColumns, scopeRelated } from './columnRights.mts';

const nodeRequire = createRequire(import.meta.url);

type Field = import('./queryCompilerSearch.mts').Field;
type TableMeta = import('./queryCompilerSearch.mts').TableMeta;
type RelatedTables = import('./queryCompilerRelation.mts').RelatedTables;
type AccessFilter = { where: string; params: unknown[] };

const core = nodeRequire('./queryCompilerCore') as {
    CompileError: new (message: string) => Error;
    qi(name: string): string;
    assertTableMeta(tableMeta: TableMeta): void;
    fieldMap(tableMeta: TableMeta): Map<string, Field>;
    resolveColumn(tableMeta: TableMeta, fieldName: unknown, fm?: Map<string, Field>): string;
};
const { resolveDialect } = nodeRequire('./engineFlag') as { resolveDialect(opts: unknown): string };

const { CompileError, qi } = core;

/** Terms one value search takes. */
export const MAX_VALUE_TERMS = 5;
/** Values one column answers at most. */
export const MAX_VALUE_ROWS = 50;
/** The word similarity (pg_trgm) from which a value counts as looking like a term. */
export const TRIGRAM_THRESHOLD = 0.5;
/** A schema name as pg_extension reports it: a plain identifier, quoted when used. */
const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,62}$/;

/** Field types whose stored value is one piece of text a person would filter with eq. */
const VALUE_TYPES = new Set(['text', 'select']);

/** Whether a field's values can be searched as values (text, select, a stored computed text). */
export function isValueField(field: Field | undefined): boolean {
    if (!field || typeof field.type !== 'string') return false;
    if (VALUE_TYPES.has(field.type)) return true;
    if (field.type !== 'computed' || !field.computed || field.computed.stored !== true) return false;
    const rt = (field.computed as { type?: string }).type;
    return !rt || rt === 'text';
}

export type ValueSearchOpts = {
    field: string;
    terms: string[];
    limit?: number;
    /** The schema pg_trgm lives in, or null/absent: no fuzzy match. Postgres only. */
    trigram?: string | null;
    filters?: unknown;
    match?: unknown;
    dialect?: string;
};

function checkedTerms(terms: unknown): string[] {
    const list = (Array.isArray(terms) ? terms : []).filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim());
    if (!list.length) throw new CompileError('a value search needs at least one term');
    if (list.length > MAX_VALUE_TERMS) throw new CompileError(`a value search takes at most ${MAX_VALUE_TERMS} terms`);
    return list;
}

/**
 * The values of one column that hold (or, with pg_trgm, look like) any of the
 * terms, with how many rows hold each: rows `{ value, n }` (and `score` with pg_trgm).
 */
export function compileValueSearch(table: TableMeta, opts: ValueSearchOpts, accessFilter: AccessFilter, relatedTables?: RelatedTables): { sql: string; params: unknown[] } {
    const dialect = resolveDialect(opts);
    core.assertTableMeta(table);
    const { tableMeta } = scopeColumns(table, accessFilter);
    const fm = core.fieldMap(tableMeta);
    const field = fm.get(opts.field);
    if (!isValueField(field)) throw new CompileError(`"${opts.field}" is not a text or select field whose values can be searched`);
    const col = core.resolveColumn(tableMeta, opts.field, fm);
    const terms = checkedTerms(opts.terms);
    const limit = Math.min(Math.max(1, Math.trunc(Number(opts.limit) || 10)), MAX_VALUE_ROWS);
    const { where, params } = compileWhere({
        tableMeta, fm, filters: opts.filters, accessFilter, dialect, match: opts.match ?? 'all', related: scopeRelated(relatedTables),
    });
    const text = textOf(col, { tableMeta, field, name: opts.field }, dialect);
    const like = terms.map(() => `${text} ${likeOf(dialect)} ? ESCAPE '\\'`);
    const likeParams = terms.map((t) => `%${likeEscape(t)}%`);
    const trigram = dialect === 'pg' && typeof opts.trigram === 'string' && SCHEMA_RE.test(opts.trigram) ? qi(opts.trigram) : null;
    if (!trigram) {
        return {
            sql: `SELECT ${col} AS ${qi('value')}, COUNT(*) AS ${qi('n')} FROM ${qi(tableMeta.key as string)} ${where}`
                + ` AND ${col} IS NOT NULL AND (${like.join(' OR ')}) GROUP BY ${col} ORDER BY ${qi('n')} DESC, ${col} LIMIT ?`,
            params: [...params, ...likeParams, limit],
        };
    }
    const sim = terms.map(() => `${trigram}.word_similarity(?, ${text})`);
    const score = sim.length > 1 ? `GREATEST(${sim.join(', ')})` : sim[0];
    return {
        sql: `SELECT ${col} AS ${qi('value')}, COUNT(*) AS ${qi('n')}, MAX(${score}) AS ${qi('score')} FROM ${qi(tableMeta.key as string)} ${where}`
            + ` AND ${col} IS NOT NULL AND (${like.join(' OR ')} OR ${score} >= ?) GROUP BY ${col}`
            + ` ORDER BY ${qi('score')} DESC, ${qi('n')} DESC, ${col} LIMIT ?`,
        // In the order the placeholders appear: the score in the select list, the WHERE, the matches.
        params: [...terms, ...params, ...likeParams, ...terms, TRIGRAM_THRESHOLD, limit],
    };
}
