/**
 * The top N of a measure query: `topN: { n, by: <a measure column of the answer>, others?: true }`.
 *
 * The query is answered twice in one statement. The first answer ranks the groups of the one
 * split by the `by` column, largest first; the second groups the facts again with every group
 * outside the first n folded into one row, "others" (`_others` true, the split's own column
 * empty). Every measure of that row is folded over its facts, not added up from the rows it
 * replaces, so an average or a distinct count of "others" is right too.
 *
 * A top N ranks one split that is no date; a measure hidden from the viewer cannot rank.
 */

import { fail, MeasureQueryError } from './measureFilters.mts';
import { measureLimit, rangeWords } from './measureLimits.mts';

export type TopN = { n: number; by: string; others: boolean };

export const OTHERS_COLUMN = '_others';

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The column a top N ranks by: a measure column the viewer sees, else an unknown measure. */
function checkRankBy(by: unknown, ctx: { columns: string[]; hidden: ReadonlySet<string> }): void {
    if (typeof by !== 'string' || !by) fail('topN.by names a measure column of the answer');
    if (ctx.hidden.has(by as string) || !ctx.columns.includes(by as string)) throw new MeasureQueryError(`unknown measure: ${String(by)}`, 'unknown_measure');
}

/** The topN of a query, checked against its by entries and the measure columns it answers. */
export function parseTopN(raw: unknown, ctx: { byCount: number; dateSplit: boolean; columns: string[]; hidden: ReadonlySet<string> }): TopN | null {
    if (raw === undefined || raw === null) return null;
    if (!isObject(raw)) return fail('topN is { n, by, others? }');
    const extra = Object.keys(raw).filter((k) => !['n', 'by', 'others'].includes(k));
    if (extra.length) fail(`topN does not read ${extra.join(', ')}`);
    if (!Number.isInteger(raw.n) || (raw.n as number) < 1 || (raw.n as number) > measureLimit('topN')) fail(`topN.n is a whole number, ${rangeWords('topN')}`);
    checkRankBy(raw.by, ctx);
    if (raw.others !== undefined && typeof raw.others !== 'boolean') fail('topN.others is true or false');
    if (ctx.byCount !== 1 || ctx.dateSplit) fail('topN ranks one split that is no date: give the query exactly one by entry, a field or a path');
    return { n: raw.n as number, by: raw.by as string, others: raw.others === true };
}

/** The test "this group is one of the top n" over the ranked keys in "__top". */
export function inTopSql(keySql: string): string {
    return `EXISTS (SELECT 1 FROM "__top" WHERE "__top"."__k" IS NOT DISTINCT FROM ${keySql})`;
}
