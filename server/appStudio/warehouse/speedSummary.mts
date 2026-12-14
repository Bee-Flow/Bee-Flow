/**
 * Summary tables the learning job proposes (speedLearn.mts): for a slow, frequent measure question that
 * reads most of a large model table, a summary by the columns it splits and filters on, and by its
 * date per period, with the totals the table's measures need (summaryCreate.mts makes it when a person
 * applies the proposal). The proposal carries its costs, all ESTIMATES from the database's statistics:
 * how many rows the summary has, how much it adds to each refresh, and how fast the question would be.
 *
 * THE RULES (decideSummary), for a measure shape that an index does not help (it reads most of the
 * table, or splits by columns with few values); the first that applies decides, null keeps the
 * index's own verdict:
 *   null              not a measure question; one the pipeline compiles (a summary does not serve it); a
 *                     picture in time (its periods do not add up);
 *                     fewer than STUDIO_SPEED_SUMMARY_MIN_ROWS rows (default 1000000; 0: no summary is
 *                     ever proposed)
 *   summary_exists    a summary of the table answers it already (fresh or about to be)
 *   summary_pending   the same summary is proposed for another question
 *   summary_wide      it would split by more than MAX_SUMMARY_BY columns beside its date
 *   summary_link      it splits or filters by a link (or a file, a list): a summary keeps plain values only
 *   no_statistics     a column has no statistics yet
 *   summary_no_shrink the summary would keep more than a tenth of the rows (STUDIO_SPEED_SUMMARY_MIN_SHRINK,
 *                     default 10 times fewer)
 *   summary_no_measures no measure of the table adds up from a summary
 *   summary           otherwise: a proposal. A summary is never made without a person: it is a model
 *                     table in the data model the person exports and versions.
 *
 * Distinct counts are not a reason to propose one: they do not add up from groups (summaryChoice.mts).
 */

import { createRequire } from 'node:module';

import { isCalc, measuresOf } from '../../core/dataEngine/measures/measureCalc.mts';
import { coversLevel, summariesOf, type SummarySpec } from '../../core/dataEngine/measures/summaryTables.mts';
import { isPicture } from '../../core/dataEngine/measures/measureTime.mts';
import type { ShapeRow } from '../../stores/studioAppData/questionLog.mts';
import type { QuestionShape } from './questionShape.mts';
import { MAX_SUMMARY_BY, SUMMARY_SPLIT_TYPES, summaryDefOf, type SummaryDef } from './summaryDef.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type SummaryLimits = { minRows: number; minShrink: number };

export function summaryLimits(): SummaryLimits {
    const min = envInt('STUDIO_SPEED_SUMMARY_MIN_ROWS', 1_000_000, { min: 0 });
    return { minRows: min === 0 ? Infinity : min, minShrink: Math.max(1, envInt('STUDIO_SPEED_SUMMARY_MIN_SHRINK', 10, { min: 1 })) };
}

/** Column statistics as speedLearn.mts reads them, with the lowest and highest value of a column when known. */
export type SummaryStats = Map<string, { distinct: number; nullShare: number; low?: string | null; high?: string | null }>;

export type SummaryVerdict = { decision: 'proposed' | 'left'; reason: string; detail: Obj };

/** Rows a refresh reads per second while it groups: the basis of the refresh estimate. */
const ROWS_PER_SECOND = 2_000_000;
/** The fastest a question is estimated to answer from a summary. */
const FLOOR_MS = 50;
const LEVEL_DAYS: Readonly<Record<string, number>> = Object.freeze({ day: 1, week: 7, month: 30.44, quarter: 91.31, year: 365.25 });
const DATE_TYPES = new Set(['date', 'datetime']);

const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);

/** The summary a shape wants: its split and filter columns, and its date per period. */
export function summaryDefFor(s: QuestionShape, table: Obj): SummaryDef {
    const typeOf = (k: string): string => String(fieldsOf(table).find((f) => f.key === k)?.type ?? '');
    const cols = [...new Set([...s.group, ...s.join, ...s.filters.map((f) => f.col)])].sort();
    const ranged = new Set(s.filters.filter((f) => f.op === 'range').map((f) => f.col));
    const dates = cols.filter((c) => DATE_TYPES.has(typeOf(c)) && (s.group.includes(c) ? !!s.grain : ranged.has(c)));
    const date = dates.length === 1 ? { field: dates[0], level: s.group.includes(dates[0]) ? String(s.grain) : 'day' } : null;
    return { by: cols.filter((c) => c !== date?.field), date };
}

/** Whether a summary answers what a shape asks (its columns, its period). */
function answers(spec: SummarySpec, def: SummaryDef): boolean {
    if (!def.by.every((c) => spec.dims.includes(c))) return false;
    if (!def.date) return true;
    return !!spec.date && spec.date.field === def.date.field && coversLevel(spec.date.level, def.date.level);
}

/** How many periods of `level` lie between the lowest and highest value of the date column (null: unknown). */
function periods(st: { distinct: number; low?: string | null; high?: string | null } | undefined, level: string): number | null {
    if (!st) return null;
    const low = st.low ? Date.parse(st.low) : Number.NaN;
    const high = st.high ? Date.parse(st.high) : Number.NaN;
    if (Number.isFinite(low) && Number.isFinite(high) && high >= low) return Math.max(1, Math.ceil((high - low) / 86_400_000 / LEVEL_DAYS[level]) + 1);
    return st.distinct > 0 ? Math.max(1, Math.ceil(st.distinct / LEVEL_DAYS[level])) : null;
}

/** The estimated rows of a summary: the product of the values of its columns and its periods, at most the table's rows. */
export function estimateRows(def: SummaryDef, stats: SummaryStats, rows: number): number | null {
    let n = 1;
    for (const c of def.by) {
        const st = stats.get(c);
        if (!st || !(st.distinct > 0)) return null;
        n *= Math.max(1, Math.round(st.distinct)) + (st.nullShare > 0 ? 1 : 0);
    }
    if (def.date) {
        const p = periods(stats.get(def.date.field), def.date.level);
        if (p === null) return null;
        n *= p;
    }
    return Math.min(rows, Math.max(1, Math.round(n)));
}

/** Whether a base measure of `table` adds up from a summary (a total, a count, the lowest, highest or average of a field). */
function hasAdditiveMeasure(model: unknown, table: Obj): boolean {
    return measuresOf(model).some((m) => {
        if (isCalc(m) || (m.table !== table.id && m.table !== table.key)) return false;
        const agg = isObject(m.agg) ? m.agg : {};
        return typeof agg.expr !== 'string' && agg.orderBy === undefined && m.asOf === undefined && ['sum', 'count', 'avg', 'min', 'max'].includes(String(agg.fn));
    });
}

const sameDef = (a: SummaryDef, b: SummaryDef | null): boolean => !!b && JSON.stringify([[...a.by].sort(), a.date]) === JSON.stringify([[...b.by].sort(), b.date]);

export type SummaryInput = {
    shape: ShapeRow; rows: number | null; stats: SummaryStats; model: unknown; table: Obj;
    /** The summaries other questions of the table have as proposals. */
    proposed: Array<Obj | null>;
    limits: SummaryLimits;
};

/** The rules of the header, for one slow measure shape an index does not help. */
export function decideSummary(input: SummaryInput): SummaryVerdict | null {
    const { shape, rows, stats, model, table, limits } = input;
    const s = shape.shape as unknown as QuestionShape;
    if (s.kind !== 'measure' || s.pipeline || rows === null || rows < limits.minRows || isPicture(table)) return null;
    const def = summaryDefFor(s, table);
    const asked = { asked: shape.asked, slow: shape.slow, p50Ms: shape.p50Ms };
    const have = summariesOf(model, table.id).find((spec) => answers(spec, def));
    if (have) return { decision: 'left', reason: 'summary_exists', detail: { ...asked, summary: String(have.table.name ?? have.table.key) } };
    if (input.proposed.some((d) => sameDef(def, summaryDefOf(d)))) return { decision: 'left', reason: 'summary_pending', detail: { ...asked, summary: def } };
    if (def.by.length > MAX_SUMMARY_BY) return { decision: 'left', reason: 'summary_wide', detail: { ...asked, columns: def.by.length } };
    const typeOf = (k: string): string => String(fieldsOf(table).find((f) => f.key === k)?.type ?? 'text');
    if (def.by.some((k) => !SUMMARY_SPLIT_TYPES.has(typeOf(k)))) return { decision: 'left', reason: 'summary_link', detail: asked };
    const estRows = estimateRows(def, stats, rows);
    if (estRows === null) return { decision: 'left', reason: 'no_statistics', detail: asked };
    if (estRows * limits.minShrink > rows) return { decision: 'left', reason: 'summary_no_shrink', detail: { ...asked, rows, estRows } };
    if (!hasAdditiveMeasure(model, table)) return { decision: 'left', reason: 'summary_no_measures', detail: asked };
    const estMs = shape.p50Ms === null ? null : Math.max(FLOOR_MS, Math.round(shape.p50Ms * (estRows / rows)));
    const refreshSeconds = Math.max(1, Math.round(rows / ROWS_PER_SECOND));
    return { decision: 'proposed', reason: 'summary', detail: { ...asked, rows, summary: def, estRows, estMs, refreshSeconds } };
}

/** Whether a decided shape is one an index did not help, so a summary may: it reads most of the table. */
export function summaryMayHelp(reason: string): boolean {
    return reason === 'reads_most' || reason === 'few_values';
}
