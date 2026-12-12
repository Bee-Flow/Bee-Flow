/**
 * The numbers of a measure in its panel, before it is saved: the latest months of its date field,
 * one line for everything before them, one line for the rows that have no date, and the total of
 * every row the measure counts. For a sum or a count the lines add up to the total.
 *
 * Two roads, one shape. A saved measure whose rule the person did not change is read as the
 * screens read it: measures reads through the data batch, so the panel shows what a tile shows,
 * also for a rule the form cannot express. A new measure, or a changed rule, is read as an inline
 * aggregate over its table (with the conditions of the form and the rule the AI builder wrote,
 * where an aggregate can say it). Pure: measureApi.previewNumbers sends the reads.
 */
import type { Measure, MeasureModel } from './measuresModel';
import type { MeasureDraft } from './measureEdit';
import { draftOf, draftProblems, keptClauses, PREVIEW_MONTHS, tableByRef, whereOf } from './measureEdit';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** What a line of the preview is: a month, the months before those, the rows without a date, or the total. */
type PreviewLineKind = 'period' | 'earlier' | 'undated' | 'total';

/** One line of a preview: the period (a month key such as "2026-10", or null) and the number. */
export interface PreviewRow { period: string | null; value: number | null; kind?: PreviewLineKind }
export interface Preview {
    rows: PreviewRow[];
    percent: boolean;
    /** The rule the AI builder wrote could not be sent with these numbers: they leave it out. */
    leavesOut?: boolean;
    /** A summary table answered in place of the measure's table (server measureRead.mts): its period and splits. */
    answeredFrom?: AnsweredFrom;
}

/** The summary table that answered a measure read: its name, period and splits by name. */
export interface AnsweredFrom { tableId: string; name: string; level: string | null; by: string[] }

/** The summary that answered one read of the data batch, or null when its own table answered. */
export function answeredFromOf(data: unknown): AnsweredFrom | null {
    const a = isObject(data) && isObject(data.answeredFrom) ? data.answeredFrom : null;
    if (!a || typeof a.tableId !== 'string') return null;
    const by = Array.isArray(a.by) ? a.by.filter(isObject).map((b) => String(b.name ?? b.key ?? '')).filter(Boolean) : [];
    return { tableId: a.tableId, name: String(a.name ?? ''), level: typeof a.level === 'string' ? a.level : null, by };
}

/** The reads of a preview and how their answers become its lines. */
export interface PreviewPlan {
    reads: Obj[];
    /** The column of the month in the answer of the read `months`, or null without a date. */
    monthColumn: string | null;
    /** The column of the number in every answer. */
    valueColumn: string;
    /** A sum or a count: the lines add up, so the months before the shown ones get a line of their own. */
    additive: boolean;
    leavesOut: boolean;
}

const ADDITIVE = new Set(['sum', 'count']);

/** Whether the draft still says what the saved measure says (its name aside). */
function sameRule(draft: MeasureDraft, measure: Measure | null, model: MeasureModel | null | undefined): boolean {
    if (!measure?.key) return false;
    // The switches and the parent change no number of the measure itself.
    const { name: _a, variants: _v, versionOf: _p, ...now } = draft;
    const { name: _b, variants: _w, versionOf: _q, ...saved } = draftOf(measure, model);
    return JSON.stringify(now) === JSON.stringify(saved);
}

const dateClause = (dateField: string, op: 'isNull' | 'isNotNull'): Obj => (dateField.includes('.') ? { path: dateField, op } : { field: dateField, op });

/** The date levels from fine to coarse (server measureCompiler.mts LEVEL_ORDER). */
const LEVEL_ORDER = ['hour', 'day', 'week', 'month', 'quarter', 'year'];

/** The level the preview splits a saved measure by: the month, or the measure's grain when that is coarser. */
function previewLevel(grain: string | undefined): string {
    return grain && LEVEL_ORDER.indexOf(grain) > LEVEL_ORDER.indexOf('month') ? grain : 'month';
}

/** The reads of a saved measure, as a screen reads it. */
function measureReads(measure: Measure): PreviewPlan {
    const key = measure.key;
    const dateField = measure.calc ? '' : (measure.dateField || '');
    const total = { id: 'total', kind: 'measures', measures: [key] };
    const fn = measure.agg?.fn || 'count';
    if (!dateField) return { reads: [total], monthColumn: null, valueColumn: key, additive: false, leavesOut: false };
    // Per month, or per the measure's own grain where that is coarser (a measure kept per quarter
    // cannot be split per month). The column is named here: the server's own name for a date over
    // a relation ("customer.since_month") is no column name.
    const level = previewLevel(measure.grain);
    const monthColumn = `${dateField.split('.').join('_')}_${level}`;
    return {
        reads: [
            { id: 'months', kind: 'measures', measures: [key], by: [{ date: dateField, level, as: monthColumn }], filters: [dateClause(dateField, 'isNotNull')], sort: [{ by: monthColumn, dir: 'desc' }], limit: PREVIEW_MONTHS + 1 },
            { id: 'undated', kind: 'measures', measures: [key], filters: [dateClause(dateField, 'isNull')] },
            total,
        ],
        monthColumn,
        valueColumn: key,
        additive: !measure.calc && !measure.agg?.expr && ADDITIVE.has(fn),
        leavesOut: false,
    };
}

/** A clause of a measure's own `where` as an inline aggregate filter, or null when an aggregate cannot say it. */
function asAggregateFilter(clause: unknown): Obj | null {
    if (!isObject(clause) || typeof clause.op !== 'string') return null;
    if (typeof clause.field === 'string' && !clause.field.includes('.')) return { ...clause };
    return null;
}

/** The reads of a draft as an inline aggregate over its table. */
function inlineReads(draft: MeasureDraft, model: MeasureModel | null | undefined, measure: Measure | null, tableId: string): PreviewPlan {
    const kept = keptClauses(measure);
    const sendable = kept.map(asAggregateFilter);
    const filters = [...whereOf(draft, model), ...sendable.filter((f): f is Obj => f !== null)];
    const aggregates = [{ fn: draft.fn, as: 'value', ...(draft.field ? { field: draft.field } : {}) }];
    const read = (id: string, extra: Obj[], more: Obj = {}): Obj => ({ id, kind: 'aggregate', tableId, aggregates, ...(filters.length || extra.length ? { filters: [...filters, ...extra] } : {}), ...more });
    const leavesOut = sendable.some((f) => f === null);
    if (!draft.dateField) return { reads: [read('total', [])], monthColumn: null, valueColumn: 'value', additive: false, leavesOut };
    const monthColumn = `${draft.dateField}_month`;
    return {
        reads: [
            read('months', [{ field: draft.dateField, op: 'isNotNull' }], { groupBy: [{ field: draft.dateField, bucket: 'month' }], sort: { field: monthColumn, dir: 'desc' }, limit: PREVIEW_MONTHS + 1 }),
            read('undated', [{ field: draft.dateField, op: 'isNull' }]),
            read('total', []),
        ],
        monthColumn,
        valueColumn: 'value',
        additive: ADDITIVE.has(draft.fn),
        leavesOut,
    };
}

/**
 * The reads that preview `draft`: the saved measure's own reads while its rule is unchanged (or
 * while the form cannot express it), else an inline aggregate. Null while the draft is not
 * complete enough to count.
 */
export function previewPlan(draft: MeasureDraft, model: MeasureModel | null | undefined, measure: Measure | null, opts: { byForm: boolean }): PreviewPlan | null {
    if (measure?.key && (!opts.byForm || sameRule(draft, measure, model))) return measureReads(measure);
    if (draftProblems(draft, model).some((p) => p !== 'name')) return null;
    const table = tableByRef(model, draft.table);
    const tableId = table?.id || table?.key;
    return tableId ? inlineReads(draft, model, measure, tableId) : null;
}

const num = (v: unknown): number | null => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    return null;
};

/** The rows of one answer of the batch, by the read's id. */
export type PreviewAnswers = Record<string, Obj[]>;

/**
 * The lines of a preview from the answers of its reads: the months (the latest last), the months
 * before them (a sum or a count only), the rows without a date and the total.
 */
export function previewLines(plan: PreviewPlan, answers: PreviewAnswers): Preview {
    const value = (rows: Obj[] | undefined): number | null => num(rows?.[0]?.[plan.valueColumn]);
    const total = value(answers.total);
    const totalLine: PreviewRow = { period: null, value: total, kind: 'total' };
    if (!plan.monthColumn) return { rows: (answers.total ?? []).length ? [totalLine] : [], percent: false, ...(plan.leavesOut ? { leavesOut: true } : {}) };
    const column = plan.monthColumn;
    const all = (answers.months ?? []).filter((r) => r[column] != null);
    const shown = all.slice(0, PREVIEW_MONTHS).reverse();
    const rows: PreviewRow[] = shown.map((r) => ({ period: String(r[column]), value: num(r[plan.valueColumn]), kind: 'period' }));
    const undated = value(answers.undated);
    if (plan.additive && all.length > PREVIEW_MONTHS && total !== null) {
        const counted = rows.reduce((s, r) => s + (r.value ?? 0), 0) + (undated ?? 0);
        rows.unshift({ period: null, value: total - counted, kind: 'earlier' });
    }
    if (undated !== null && undated !== 0) rows.push({ period: null, value: undated, kind: 'undated' });
    if (rows.length) rows.push(totalLine);
    return { rows, percent: false, ...(plan.leavesOut ? { leavesOut: true } : {}) };
}
