/**
 * A summary table as a proposal names it (speedSummary.mts, speedTools.mts) and the decision keeps it
 * (its `detail.summary`): the split columns, field keys of the table it summarises, and optionally its
 * date per period. summaryCreate.mts makes the table from it. Pure, and below everything that reads it.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What a summary keeps: the split columns (field keys of the base) and, optionally, a date per period. */
export type SummaryDef = { by: string[]; date: { field: string; level: string } | null };

/** The most split columns a summary has (beside its date). */
export const MAX_SUMMARY_BY = 4;

/** The field types a summary splits by: a plain value a recipe reads (a link, a file or a list is none). */
export const SUMMARY_SPLIT_TYPES: ReadonlySet<string> = new Set(['text', 'select', 'number', 'bool', 'date', 'datetime']);

/** The summary of a decision's detail, or null (speedLearn.mts and speedTools.mts write it). */
export function summaryDefOf(detail: unknown): SummaryDef | null {
    const s = isObject(detail) && isObject(detail.summary) ? detail.summary : null;
    if (!s || !Array.isArray(s.by)) return null;
    const by = s.by.filter((k): k is string => typeof k === 'string');
    const date = isObject(s.date) && typeof s.date.field === 'string' && typeof s.date.level === 'string' ? { field: s.date.field, level: s.date.level } : null;
    return { by, date };
}
