/**
 * `{ sort: [{ column: "<column>", desc?: true }, …] }`: the order the rows are shown in. A stored
 * table has no order of its own (a screen or a measure says its own), so a sort is the order of the
 * preview only: a refresh passes the rows on as they are, and a preview of the recipe (or of a step
 * after the sort) shows them in this order (`orderBySql`, queryCompilerRecipe.mts). Empty values come
 * last; rows with equal values keep the order of their ids.
 *
 * Lineage: nothing changes. LAYER: core/, pure.
 */

import { columnOf, isObject, onlyColumnsOf, qi } from './shared.mts';
import type { Shape, StepKind } from './types.mts';

const MAX_COLUMNS = 8;

type Body = Array<{ column: string; desc?: boolean }>;

export const sortStep: StepKind = {
    kind: 'sort',
    check(body, before, ctx) {
        const where = `${ctx.where}.sort`;
        if (!Array.isArray(body) || body.length < 1 || body.length > MAX_COLUMNS) return [`${where} must list 1 to ${MAX_COLUMNS} columns: [{ "column": "<column>", "desc": true }]`];
        const out: string[] = [];
        body.forEach((s, i) => {
            const fits = isObject(s) && Object.keys(s).every((k) => k === 'column' || k === 'desc') && (s.desc === undefined || typeof s.desc === 'boolean');
            if (!fits) out.push(`${where}[${i}] must be { column, desc? }`);
            else if (!columnOf(before, s.column)) out.push(`${where}[${i}] names ${JSON.stringify(s.column)}, not a column at this step`);
        });
        const names = body.map((s) => (isObject(s) ? s.column : null));
        if (!out.length && new Set(names).size !== names.length) out.push(`${where} names a column twice`);
        return out;
    },
    lineage(_body, before) {
        return before as Shape;
    },
    compile(_body, _before, from) {
        return { sql: `SELECT * FROM ${qi(from)}`, params: [] };
    },
    needs(body, before, after, o) {
        // The preview orders by these columns at the end, so they are carried there; a refresh does not need them.
        return onlyColumnsOf(before, o.ordered ? [...after, ...(body as Body).map((s) => s.column)] : after);
    },
    passesFilter: () => true,
};

/**
 * The ORDER BY of a preview: the last sort step's columns that are still columns of the result
 * (`have`), then the id, so the same rows show in the same order every time; null without a sort.
 */
export function orderBySql(steps: readonly unknown[], have: ReadonlySet<string>): string | null {
    const sorts = steps.filter((s): s is { sort: Body } => isObject(s) && Array.isArray(s.sort));
    const last = sorts[sorts.length - 1];
    if (!last) return null;
    const terms = last.sort.filter((s) => have.has(s.column)).map((s) => `${qi(s.column)} ${s.desc ? 'DESC' : 'ASC'} NULLS LAST`);
    return terms.length ? ` ORDER BY ${[...terms, '"id"'].join(', ')}` : null;
}
