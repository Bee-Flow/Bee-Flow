/**
 * Table lookup (./tableLookup.mts): what happens to rows between the read and the
 * answer, and what an empty answer gets instead.
 *
 *   relatedFor            the related tables a read hands the compiler: the relations
 *                         of the target (for `<relation>.<column>` filters) and its
 *                         details table read backwards (`<prefix>.<field>`).
 *   withRelationNames     a relation cell becomes the readable name of the row it points
 *                         at (its display column, else its first text column), read
 *                         under that table's own access predicate; unreadable stays the id.
 *   withDetails           the `<prefix>.<field>` columns of the rows, from the details
 *                         table, under its own access predicate.
 *   caseInsensitive       the same filters with every text `eq` without regard to case.
 *   nearestValues         for an empty answer: per text column filtered with eq/in, the
 *                         stored values that look like what was asked, else the most
 *                         common ones.
 */

import { createRequire } from 'node:module';
import { NEAREST_PER_COLUMN, columnField, countCap, fieldMapOf, isObj, visibleFields } from './tableLookupShape.mts';
import type { Clause, LinkedTable, LookupTarget, Row } from './tableLookupShape.mts';
import { isValueColumn } from './tableLookupOps.mts';
import { isQueryTimeout } from './queryTimeout.mts';

const nodeRequire = createRequire(import.meta.url);

type Compiled = { sql: string; params: unknown[]; limit?: number };
type RelatedTables = Record<string, { tableMeta: LinkedTable['tableMeta']; accessFilter: LinkedTable['accessFilter']; via?: string }>;
type QueryCompiler = {
    compileRecordList(t: unknown, o: Record<string, unknown>, a: unknown, r?: unknown): Compiled;
    compileAggregate(t: unknown, o: Record<string, unknown>, a: unknown, r?: unknown): Compiled;
    compileRecordCount(t: unknown, o: Record<string, unknown>, a: unknown, r?: unknown): Compiled;
    compileValueSearch(t: unknown, o: Record<string, unknown>, a: unknown, r?: unknown): Compiled;
    MAX_RESULT_ROWS: number;
};
const qc = (): QueryCompiler => nodeRequire('./queryCompiler') as QueryCompiler;

/** Ids one read of related rows binds. */
const ID_BATCH = 200;
const NO_ROWS = '1=0';

function rowsOf(res: unknown): Row[] {
    if (Array.isArray(res)) return res as Row[];
    if (isObj(res) && Array.isArray(res.rows)) return res.rows as Row[];
    return [];
}

/** The related tables of a read: relations by field key, the details table under its prefix. */
export function relatedFor(target: Pick<LookupTarget, 'related' | 'details'>): RelatedTables | undefined {
    const out: RelatedTables = {};
    for (const [key, rel] of Object.entries(target.related || {})) out[key] = { tableMeta: rel.tableMeta, accessFilter: rel.accessFilter };
    const d = target.details;
    if (d) out[d.prefix] = { tableMeta: d.tableMeta, accessFilter: d.accessFilter, via: d.link };
    return Object.keys(out).length ? out : undefined;
}

/** Whether a filter list names a column through a relation or a details table (a dotted name), at any depth. */
export function usesRelated(filters: unknown): boolean {
    if (!Array.isArray(filters)) return false;
    return filters.some((f) => isObj(f) && ((typeof f.field === 'string' && f.field.includes('.'))
        || usesRelated(f.any) || usesRelated(f.all) || usesRelated(isObj(f.not) ? [f.not] : [])));
}

/** The related tables a read hands the compiler: only when a filter goes through one, so every other read compiles as before. */
export function readOf(target: LookupTarget, filters: Clause[]): { related: RelatedTables } | undefined {
    const related = usesRelated(filters) ? relatedFor(target) : undefined;
    return related ? { related } : undefined;
}

/** How many rows match, exact up to the cap; a count past the statement deadline answers null. */
export async function countRows(target: LookupTarget, filters: Clause[], match: 'all' | 'any'): Promise<number | null> {
    const cap = countCap();
    const count = qc().compileRecordCount(target.tableMeta, {
        filters, match, ...(Number.isFinite(cap) ? { cap: cap + 1 } : {}), dialect: target.dialect,
    }, target.accessFilter, readOf(target, filters));
    try {
        return Number(rowsOf(await target.query(count.sql, count.params))[0]?.total) || 0;
    } catch (e) {
        if (isQueryTimeout(e)) return null;
        throw e;
    }
}

/** The column that names a row of a related table: its display column if the reader may read it, else its first text column. */
function labelColumn(rel: LinkedTable, displayField: unknown): string | null {
    const fm = visibleFields(rel.tableMeta, rel.accessFilter);
    if (!fm) return null;
    if (typeof displayField === 'string' && fm.has(displayField)) return displayField;
    for (const f of fm.values()) if (f.type === 'text' && typeof f.key === 'string') return f.key;
    return null;
}

async function namesOf(target: LookupTarget, rel: LinkedTable, label: string, ids: string[]): Promise<Map<string, unknown>> {
    const found = new Map<string, unknown>();
    for (let i = 0; i < ids.length; i += ID_BATCH) {
        const batch = ids.slice(i, i + ID_BATCH);
        const c = qc().compileRecordList(rel.tableMeta, {
            filters: [{ field: 'id', op: 'in', value: batch }], limit: batch.length, maxLimit: qc().MAX_RESULT_ROWS, dialect: target.dialect,
        }, rel.accessFilter, { fields: [label] });
        for (const r of rowsOf(await target.query(c.sql, c.params))) found.set(String(r.id), r[label]);
    }
    return found;
}

/**
 * The rows with each relation column among `fields` holding the name of the row it
 * points at. Rows are copied; a relation whose table the caller did not hand over,
 * that the reader may not read, or without a text column stays the raw id.
 */
export async function withRelationNames(target: LookupTarget, rows: Row[], fields: string[]): Promise<Row[]> {
    if (!rows.length || !target.related) return rows;
    const fm = fieldMapOf(target.tableMeta);
    let out = rows;
    for (const key of fields) {
        const f = fm.get(key);
        const rel = f && f.type === 'relation' && Object.hasOwn(target.related, key) ? target.related[key] : null;
        if (!rel || rel.accessFilter.where === NO_ROWS) continue;
        const label = labelColumn(rel, f?.relation?.displayField);
        const ids = [...new Set(out.map((r) => r[key]).filter((v): v is string | number => typeof v === 'string' || typeof v === 'number').map(String))];
        if (!label || !ids.length) continue;
        const names = await namesOf(target, rel, label, ids);
        out = out.map((r) => {
            const name = r[key] === null || r[key] === undefined ? undefined : names.get(String(r[key]));
            return name === undefined || name === null || name === '' ? r : { ...r, [key]: name };
        });
    }
    return out;
}

/** The rows with the asked `<prefix>.<field>` columns filled from the details table (one details row per row). */
export async function withDetails(target: LookupTarget, rows: Row[], fields: string[]): Promise<Row[]> {
    const d = target.details;
    if (!d || !rows.length || d.accessFilter.where === NO_ROWS) return rows;
    const prefix = `${d.prefix}.`;
    const keys = fields.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
    if (!keys.length) return rows;
    const ids = [...new Set(rows.map((r) => r.id).filter((v): v is string | number => typeof v === 'string' || typeof v === 'number'))];
    const byParent = new Map<string, Row>();
    for (let i = 0; i < ids.length; i += ID_BATCH) {
        const batch = ids.slice(i, i + ID_BATCH);
        const c = qc().compileRecordList(d.tableMeta, {
            filters: [{ field: d.link, op: 'in', value: batch }], limit: batch.length, maxLimit: qc().MAX_RESULT_ROWS, dialect: target.dialect,
        }, d.accessFilter, { fields: [d.link, ...keys] });
        for (const r of rowsOf(await target.query(c.sql, c.params))) byParent.set(String(r[d.link]), r);
    }
    return rows.map((r) => {
        const hit = byParent.get(String(r.id));
        const add: Row = {};
        for (const k of keys) add[`${prefix}${k}`] = hit ? hit[k] ?? null : null;
        return { ...r, ...add };
    });
}

/** The text `eq` clauses of a filter list (top level and inside groups) on value columns, as `[clause, path]`. */
function textEqClauses(target: LookupTarget, filters: Clause[]): Clause[] {
    const out: Clause[] = [];
    const walk = (list: unknown): void => {
        if (!Array.isArray(list)) return;
        for (const f of list) {
            if (!isObj(f)) continue;
            if (f.op === 'eq' && typeof f.field === 'string' && typeof f.value === 'string' && isValueColumn(columnField(target, f.field))) out.push(f);
            walk(f.any); walk(f.all);
            if (isObj(f.not)) walk([f.not]);
        }
    };
    walk(filters);
    return out;
}

/**
 * The same filters with every text `eq` without regard to case, or null when there
 * is none. An exact eq reads an index; this one reads the column, so it only runs
 * when the exact one found nothing.
 */
export function caseInsensitive(target: LookupTarget, filters: Clause[]): Clause[] | null {
    const eqs = new Set(textEqClauses(target, filters));
    if (!eqs.size) return null;
    const map = (list: unknown): unknown => (Array.isArray(list) ? list.map((f) => {
        if (!isObj(f)) return f;
        if (eqs.has(f)) return { ...f, ci: true };
        const g: Clause = { ...f };
        if (Array.isArray(f.any)) g.any = map(f.any);
        if (Array.isArray(f.all)) g.all = map(f.all);
        if (isObj(f.not)) g.not = (map([f.not]) as unknown[])[0];
        return g;
    }) : list);
    return map(filters) as Clause[];
}

/** The terms to look for of one eq/in clause: its value(s) as text, at most five. */
function termsOf(clause: Clause): string[] {
    const values = Array.isArray(clause.value) ? clause.value : [clause.value];
    return values.filter((v) => typeof v === 'string' || typeof v === 'number').map((v) => String(v).trim()).filter(Boolean).slice(0, 5);
}

async function valuesLike(target: LookupTarget, field: string, terms: string[], trigram: string | null): Promise<Array<{ value: unknown; rows: number }>> {
    const c = qc().compileValueSearch(target.tableMeta, { field, terms, limit: NEAREST_PER_COLUMN, trigram, dialect: target.dialect }, target.accessFilter);
    const like = rowsOf(await target.query(c.sql, c.params));
    if (like.length) return like.map((r) => ({ value: r.value, rows: Number(r.n) || 0 }));
    const top = qc().compileAggregate(target.tableMeta, {
        groupBy: [{ field, as: 'value' }], aggregates: [{ fn: 'count', as: 'n' }], sort: { field: 'n', dir: 'desc' }, limit: NEAREST_PER_COLUMN, dialect: target.dialect,
    }, target.accessFilter);
    return rowsOf(await target.query(top.sql, top.params)).filter((r) => r.value !== null && r.value !== '').map((r) => ({ value: r.value, rows: Number(r.n) || 0 }));
}

/**
 * For a lookup that found nothing: per plain text column it filtered with eq or in
 * (at most two), the stored values that hold or look like what was asked, else the
 * most common values of that column. Read under the target's access filter only,
 * so a value is never one the reader could not have found.
 */
export async function nearestValues(target: LookupTarget, filters: Clause[]): Promise<NearestValues | null> {
    const asked = new Map<string, string[]>();
    const walk = (list: unknown): void => {
        if (!Array.isArray(list)) return;
        for (const f of list) {
            if (!isObj(f)) continue;
            const plain = typeof f.field === 'string' && !f.field.includes('.');
            if (plain && (f.op === 'eq' || f.op === 'in') && isValueColumn(columnField(target, f.field as string))) {
                asked.set(f.field as string, [...(asked.get(f.field as string) || []), ...termsOf(f)].slice(0, 5));
            }
            walk(f.any); walk(f.all);
        }
    };
    walk(filters);
    if (!asked.size) return null;
    const trigram = target.trigram ? await target.trigram() : null;
    const out: NearestValues = {};
    for (const [field, terms] of [...asked].slice(0, 2)) {
        if (!terms.length) continue;
        out[field] = await valuesLike(target, field, terms, trigram);
    }
    return Object.keys(out).length ? out : null;
}

export type NearestValues = Record<string, Array<{ value: unknown; rows: number }>>;

/** The column-by-column part of the "no row matched" sentence: `kind holds "city" (20), "race" (20)`. */
export function nearestText(near: NearestValues): string {
    return Object.entries(near).map(([col, vals]) => (vals.length
        ? `${col} holds ${vals.map((v) => `"${String(v.value)}" (${v.rows})`).join(', ')}`
        : `${col} holds nothing like that`)).join('; ');
}

/** The note an empty answer gets, from what nearestValues found for one or more lookups. */
export function nearestNote(parts: string[]): string {
    return `No row matched. Stored values that come closest: ${parts.join(' | ')}. Filter on one of those exactly, or search the words.`;
}

export const CASE_FREE_NOTE = 'matched the text without regard to upper and lower case.';
