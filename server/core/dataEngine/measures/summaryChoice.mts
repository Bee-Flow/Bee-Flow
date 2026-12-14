/**
 * The choice step of a measure query: answer it from a summary table of its fact table
 * (summaryTables.mts) when one can give the same answer, else from the fact table itself. The
 * smallest summary that answers wins (the fewest split columns, then the coarsest period).
 *
 *   chooseSummary(model, query, who, { fresh }) → { model, query, summary }   the query rewritten
 *                                                                               onto the summary
 *                                              | { fallback, summary? }        why the fact table answers
 *
 * A SUMMARY ANSWERS when, for every base measure the query reads (calculations over them stay as
 * they are):
 *   - its fold adds up from the summary's rows: a total (sum), a count (the summary's count summed,
 *     0 for none, as a count is), the lowest and the highest, an average as a total over a count of
 *     the same field; a count of distinct values only when the counted field is a split of the
 *     summary (a distinct count does not add up from groups). Percentiles, last and first values and
 *     row expressions never do;
 *   - every filter, split and `where` names a split of the summary, or its date (a path through a link,
 *     a table in between included, never: a summary keeps plain values): by a period the summary's period adds up to, and with conditions the period keeps
 *     whole: empty or not, and "from" (gte) / "before" (lt) the first day of a period. A summary per
 *     day of a field that holds dates (no time) takes any condition on it;
 *   - the viewer reads every row of the fact table without a row rule and without hidden columns:
 *     the summary is then read under the fact table's access, so it answers exactly what the fact
 *     table would (the summary's own access, which starts with the owner, is not widened);
 *   - it is fresh: built from the data version the fact table has now (`fresh`, asked last). A
 *     summary that is behind is never used: the fact table answers, right and slower (`stale`).
 * A query the pipeline compiles (variants, a range, a top N, several fact tables, a calendar
 * split) reads the fact table, and so does a measure that reads a value as it was then (`asOf`).
 * A picture in time has no summaries (summaryTables.mts).
 *
 * LAYER: core/, pure.
 */

import { createRequire } from 'node:module';

import { closureOf, isCalc, measuresOf, type Measure } from './measureCalc.mts';
import { needsPipeline } from './measurePipeline.mts';
import { measureEntryKeys } from './measureEntry.mts';
import { findTable, tableIdentity, type Field, type Model, type Table } from './measurePaths.mts';
import { coversLevel, summariesOf, type SummaryAgg, type SummarySpec } from './summaryTables.mts';

const nodeRequire = createRequire(import.meta.url);
const access = nodeRequire('../accessFilter') as {
    canRead(table: Table, role: unknown): boolean;
    compileAccessFilter(table: Table, role: unknown, viewer: unknown, action: string, opts?: { dialect?: string }): { where: string; params: unknown[]; columns?: unknown };
};

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type FallbackReason = 'none' | 'pipeline' | 'access' | 'measure' | 'distinct' | 'columns' | 'stale';
export type SummaryChoice =
    | { model: Model; query: Obj; summary: SummarySpec }
    | { fallback: FallbackReason; summary?: SummarySpec };

type Who = { role: unknown; viewer: unknown };

/** Why a summary cannot answer (thrown inside a try, caught per summary). */
class NoCover extends Error {
    readonly reason: FallbackReason;
    constructor(reason: FallbackReason) { super(reason); this.reason = reason; }
}
const noCover = (reason: FallbackReason): never => { throw new NoCover(reason); };

const LEVEL_RANK = ['day', 'week', 'month', 'quarter', 'year'];
const fieldsOf = (t: Table): Field[] => (Array.isArray(t.fields) ? t.fields : []);

/** The base field a reference names (by key or id), or null. */
function baseField(base: Table, ref: unknown): Field | null {
    return typeof ref === 'string' ? fieldsOf(base).find((f) => f.key === ref || f.id === ref) ?? null : null;
}

/** A date written as a plain day (2026-03-01), as its parts; null for anything else. */
function dayParts(v: unknown): { y: number; m: number; d: number } | null {
    if (typeof v !== 'string' || v.length !== 10 || v[4] !== '-' || v[7] !== '-') return null;
    const y = Number(v.slice(0, 4)); const m = Number(v.slice(5, 7)); const d = Number(v.slice(8, 10));
    if (![y, m, d].every(Number.isInteger) || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const at = new Date(Date.UTC(y, m - 1, d));
    return at.getUTCMonth() === m - 1 ? { y, m, d } : null;
}

/** Whether `v` is the first day of a period of `level`. */
function startsPeriod(v: unknown, level: string): boolean {
    const p = dayParts(v);
    if (!p) return false;
    switch (level) {
        case 'day': return true;
        case 'week': return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() === 1;
        case 'month': return p.d === 1;
        case 'quarter': return p.d === 1 && (p.m - 1) % 3 === 0;
        default: return p.d === 1 && p.m === 1;
    }
}

/** The same rows on the summary's date column: a condition the period keeps whole (the header). */
function dateConditionHolds(spec: SummarySpec, field: Field, clause: Obj): boolean {
    const date = spec.date as NonNullable<SummarySpec['date']>;
    const op = String(clause.op);
    if (op === 'isNull' || op === 'isNotNull') return true;
    if (date.level === 'day' && field.type === 'date') return true;
    return (op === 'gte' || op === 'lt') && startsPeriod(clause.value, date.level);
}

/** A filter or `where` clause moved onto the summary, or why it cannot be. */
function clauseOnSummary(spec: SummarySpec, clause: unknown): Obj {
    if (!isObject(clause)) return noCover('columns');
    const target = typeof clause.path === 'string' ? clause.path : clause.field;
    if (typeof target !== 'string' || !target) return noCover('columns');
    const [head, ...rest] = target.split('.');
    const field = baseField(spec.base, head);
    if (!field) return noCover('columns');
    const key = String(field.key);
    if (spec.date && key === spec.date.field && rest.length === 0) {
        if (!dateConditionHolds(spec, field, clause)) noCover('columns');
        const { path: _p, ...plain } = clause;
        return { ...plain, field: spec.date.col };
    }
    if (!spec.dims.includes(key) || rest.length) return noCover('columns');
    const { path: _p, ...plain } = clause;
    return { ...plain, field: key };
}

const clausesOnSummary = (spec: SummarySpec, list: unknown): unknown => (Array.isArray(list) ? list.map((c) => clauseOnSummary(spec, c)) : list);

/** A split by a period of the date, moved onto the summary's date column when its period adds up to it. */
function periodOnSummary(spec: SummarySpec, entry: Obj): Obj {
    const field = baseField(spec.base, entry.date);
    const date = spec.date;
    if (!field || !date || String(field.key) !== date.field || !coversLevel(date.level, String(entry.level))) return noCover('columns');
    return { date: date.col, level: entry.level, as: typeof entry.as === 'string' ? entry.as : `${String(entry.date)}_${String(entry.level)}` };
}

/** A split of the query moved onto the summary, under the same column name. */
function byOnSummary(spec: SummarySpec, entry: unknown): Obj {
    if (!isObject(entry)) return noCover('columns');
    if (entry.date !== undefined) return periodOnSummary(spec, entry);
    const path = entry.path ?? entry.field;
    if (typeof path !== 'string' || !path) return noCover('columns');
    const [head, ...rest] = path.split('.');
    const field = baseField(spec.base, head);
    if (!field) return noCover('columns');
    const key = String(field.key);
    const as = typeof entry.as === 'string' ? entry.as : path.split('.').join('_');
    if (spec.date && key === spec.date.field && rest.length === 0) {
        // The date itself, without a period: the same values only for days of a field without a time.
        if (spec.date.level !== 'day' || field.type !== 'date') noCover('columns');
        return { field: spec.date.col, as };
    }
    if (!spec.dims.includes(key) || rest.length) return noCover('columns');
    return { field: key, as };
}

/** The summary column of an aggregate over a base field (or the rows, for a count without one). */
function aggColumn(spec: SummarySpec, fn: SummaryAgg['fn'], column: string | null): string | null {
    return spec.aggs.find((a) => a.fn === fn && a.column === column)?.key ?? null;
}

type Rewritten = { replaced: Measure[]; helpers: Measure[] };

/** The base field a plain measure folds (null for a count of rows); a NoCover for a fold no summary holds. */
function foldedColumn(spec: SummarySpec, m: Measure, agg: Obj): string | null {
    if (typeof agg.expr === 'string' || agg.orderBy !== undefined || agg.per !== undefined || (m as Obj).asOf !== undefined) return noCover('measure');
    if (agg.field === undefined) return null;
    const field = baseField(spec.base, agg.field);
    return field ? String(field.key) : noCover('measure');
}

/** A measure moved onto the summary: its table, its `where` and its date field. */
function placedOn(spec: SummarySpec, m: Measure): (over: Obj) => Measure {
    const where = clausesOnSummary(spec, m.where);
    const date = spec.date;
    const dateField = date && baseField(spec.base, m.dateField)?.key === date.field ? { dateField: date.col } : {};
    const { dateField: _d, ...rest } = m as Measure & Obj;
    return (over) => ({ ...rest, ...dateField, table: spec.table.id, where, ...over } as Measure);
}

/** One base measure as measures over the summary (the header names each fold). */
function measureOnSummary(spec: SummarySpec, m: Measure, n: () => string): Rewritten {
    const agg = isObject(m.agg) ? m.agg : {};
    const fn = String(agg.fn ?? '');
    const col = foldedColumn(spec, m, agg);
    const on = placedOn(spec, m);
    const needCol = (f: SummaryAgg['fn']): string => aggColumn(spec, f, col) ?? noCover('measure');
    const helper = (f: SummaryAgg['fn']): Measure => {
        const key = n();
        return { ...on({ agg: { fn: 'sum', field: needCol(f) } }), id: key, key, name: key } as Measure;
    };
    const calc = (text: string): Measure => {
        const { table: _t, agg: _a, where: _w, grain: _g, ...shown } = m as Measure & Obj;
        return { ...shown, calc: text } as Measure;
    };
    switch (fn) {
        case 'sum': return { replaced: [on({ agg: { fn: 'sum', field: needCol('sum') } })], helpers: [] };
        case 'min': case 'max': return { replaced: [on({ agg: { fn, field: needCol(fn) } })], helpers: [] };
        case 'count': {
            const h = helper('count');
            return { replaced: [calc(`coalesce(${String(h.key)}, 0)`)], helpers: [h] };
        }
        case 'avg': {
            if (col === null) return noCover('measure');
            const s = helper('sum');
            const c = helper('count');
            return { replaced: [calc(`${String(s.key)} / ${String(c.key)}`)], helpers: [s, c] };
        }
        case 'countDistinct':
            if (col === null || !spec.dims.includes(col)) return noCover('distinct');
            return { replaced: [on({ agg: { fn: 'countDistinct', field: col } })], helpers: [] };
        default: return noCover('measure');
    }
}

/** Whether the viewer reads the whole fact table with no row rule and no hidden column. */
function readsAll(base: Table, who: Who): boolean {
    if (!access.canRead(base, who.role)) return false;
    const f = access.compileAccessFilter(base, who.role, who.viewer, 'read', { dialect: 'pg' });
    return f.where === '1=1' && f.params.length === 0 && (f.columns === undefined || f.columns === null);
}

/** The query and model rewritten onto one summary, or a NoCover thrown. */
function rewriteOnto(model: Model, query: Obj, spec: SummarySpec, needed: Measure[]): { model: Model; query: Obj } {
    let i = 0;
    const n = (): string => `__bf_sum${i++}`;
    const replaced = new Map<string, Measure>();
    const helpers: Measure[] = [];
    for (const m of needed) {
        const r = measureOnSummary(spec, m, n);
        replaced.set(String(m.key), r.replaced[0]);
        helpers.push(...r.helpers);
    }
    const measures = [...measuresOf(model).map((m) => replaced.get(String(m.key)) ?? m), ...helpers];
    // The summary read under the fact table's access (the header): for this viewer, every row of both.
    const tables = (Array.isArray(model.tables) ? model.tables : []).map((t) => (isObject(t) && t.id === spec.table.id ? { ...t, access: spec.base.access } : t));
    const q: Obj = { ...query };
    if (Array.isArray(query.filters)) q.filters = clausesOnSummary(spec, query.filters);
    if (Array.isArray(query.by)) q.by = (query.by as unknown[]).map((b) => byOnSummary(spec, b));
    return { model: { ...model, tables, measures }, query: q };
}

const levelRank = (s: SummarySpec): number => (s.date ? LEVEL_RANK.indexOf(s.date.level) : LEVEL_RANK.length);

/** The base measures a query reads and their one fact table with its summaries; null when it reads none or several. */
function factOf(model: Obj, query: Obj): { bases: Measure[]; base: Table; candidates: SummarySpec[] } | null {
    const all = measuresOf(model);
    const bases = closureOf(measureEntryKeys(query.measures), all).map((k) => all.find((m) => m.key === k)).filter((m): m is Measure => !!m && !isCalc(m));
    const facts = new Set(bases.map((m) => tableIdentity(model as Model, m.table)));
    const base = bases.length && facts.size === 1 ? findTable(model as Model, bases[0].table) : null;
    const candidates = base ? summariesOf(model, base.id) : [];
    return base && candidates.length ? { bases, base, candidates } : null;
}

/** The choice step (see the header). `fresh` says whether a summary was built from the fact table's current data. */
export function chooseSummary(model: unknown, query: unknown, who: Who, o: { fresh: (s: SummarySpec) => boolean }): SummaryChoice {
    if (!isObject(model) || !isObject(query)) return { fallback: 'none' };
    const fact = factOf(model, query);
    if (!fact) return { fallback: 'none' };
    if (needsPipeline(model, query)) return { fallback: 'pipeline' };
    if (!readsAll(fact.base, who)) return { fallback: 'access' };
    const { bases, candidates } = fact;
    candidates.sort((a, b) => a.dims.length - b.dims.length || levelRank(b) - levelRank(a));
    let reason: FallbackReason = 'columns';
    let behind: SummarySpec | null = null;
    for (const spec of candidates) {
        try {
            const rewritten = rewriteOnto(model as Model, query, spec, bases);
            if (o.fresh(spec)) return { ...rewritten, summary: spec };
            behind ??= spec;
        } catch (err) {
            if (!(err instanceof NoCover)) throw err;
            if (err.reason === 'distinct' || reason === 'columns') reason = err.reason;
        }
    }
    return behind ? { fallback: 'stale', summary: behind } : { fallback: reason };
}

/** What a measure answer says about the table that answered it: the summary's id, name, period and splits. */
export function answeredFromOf(spec: SummarySpec): { tableId: string; name: string; level: string | null; by: Array<{ key: string; name: string }> } {
    const nameOf = (k: string): string => String((fieldsOf(spec.base).find((f) => f.key === k) as Obj | undefined)?.name ?? k);
    return {
        tableId: String(spec.table.id), name: String(spec.table.name ?? spec.table.key),
        level: spec.date?.level ?? null, by: spec.dims.map((k) => ({ key: k, name: nameOf(k) })),
    };
}
