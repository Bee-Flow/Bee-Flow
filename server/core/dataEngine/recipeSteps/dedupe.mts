/**
 * `{ dedupe: { by: ["<column>", …], latest: "<column>" } }`: one row per value of the `by` columns,
 * the one with the highest `latest` (a time, a number): the newest per key.
 *
 * Lineage: the columns pass; the `by` and `latest` columns decide which rows stay (`rowReads`). The
 * rows that stay are rows of the step before (their ids are kept), so a recipe that was row-preserving
 * stays so. Ties on `latest` go to the lowest id, so a refresh keeps the same row. LAYER: core/, pure.
 */

import { columnListErrors, columnOf, isObject, mergeReads, onlyColumnsOf, qi, readsOfColumns, unknownKeys } from './shared.mts';
import type { Shape, StepKind } from './types.mts';

const MAX_BY = 8;

export const dedupeStep: StepKind = {
    kind: 'dedupe',
    check(body, before, ctx) {
        const where = `${ctx.where}.dedupe`;
        if (!isObject(body)) return [`${where} must be { by: [ … ], latest }`];
        const out = [...unknownKeys(body, ['by', 'latest'], where), ...columnListErrors(body.by, before, MAX_BY, `${where}.by`)];
        if (!columnOf(before, body.latest)) out.push(`${where}.latest must name a column at this step`);
        return out;
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = body as { by: string[]; latest: string };
        return { ...b, rowReads: mergeReads(b.rowReads, readsOfColumns(b, [...o.by, o.latest])) };
    },
    compile(body, _before, from) {
        const o = body as { by: string[]; latest: string };
        const by = o.by.map(qi).join(', ');
        return { sql: `SELECT DISTINCT ON (${by}) * FROM ${qi(from)} ORDER BY ${by}, ${qi(o.latest)} DESC NULLS LAST, "id"`, params: [] };
    },
    needs(body, before, after) {
        const o = body as { by: string[]; latest: string };
        return onlyColumnsOf(before, [...after, ...o.by, o.latest]);
    },
};
