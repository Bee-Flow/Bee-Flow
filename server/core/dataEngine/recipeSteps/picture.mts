/**
 * `{ picture: { every: "day" | "week" | "month" } }`: a picture in time of the table before it, for a
 * table with a level (stock, open invoices, staff). Every row of the table before becomes one row of
 * this period: the column `period` holds the first day of the period the refresh runs in (in the
 * zone of the transaction), `picture_of` the id of the row it is a picture of, and the id of the row
 * is that id with the period (`<id>@2026-12-01`), so one thing has one row per period.
 *
 * Only the last step of a recipe (dataModel/modelTimeValidate.mts): a refresh of such a table does
 * not replace the table but replaces the rows of this period and keeps the others
 * (warehouse/modelPicture.mts), so a rerun within a period gives the same picture and a new period
 * adds one. A measure that sums a column of it takes the last period of each group instead of adding
 * the periods up (measures/measureParts.mts).
 *
 * Lineage: the columns pass; `period` is made by the clock and reads nothing; `picture_of` passes the
 * row's id. The rows are no rows of the table before (they have new ids). LAYER: core/, pure.
 */

import { columnOf, haveOf, isObject, qi, unknownKeys } from './shared.mts';
import type { Shape, StepKind } from './types.mts';

export const PICTURE_EVERY: readonly string[] = Object.freeze(['day', 'week', 'month']);
/** The columns a picture adds. */
export const PICTURE_PERIOD = 'period';
export const PICTURE_OF = 'picture_of';

export type PictureBody = { every: 'day' | 'week' | 'month' };

/** The first day of the period a refresh runs in, as SQL with the bound `every` (a date). */
export const PERIOD_SQL = 'CAST(date_trunc(?, CURRENT_DATE) AS date)';

export const pictureStep: StepKind = {
    kind: 'picture',
    check(body, before, ctx) {
        const where = `${ctx.where}.picture`;
        if (!isObject(body)) return [`${where} must be { every: "month" }`];
        const out = unknownKeys(body, ['every'], where);
        if (!PICTURE_EVERY.includes(String(body.every))) out.push(`${where}.every must be one of ${PICTURE_EVERY.join(', ')}`);
        for (const name of [PICTURE_PERIOD, PICTURE_OF]) if (columnOf(before, name)) out.push(`${where}: the table already has a column "${name}"; a picture adds it, so rename that column first`);
        return out;
    },
    lineage(_body, before) {
        const b = before as Shape;
        return {
            ...b,
            columns: [...b.columns, { key: PICTURE_PERIOD, type: 'date', reads: [], how: 'derived' }, { key: PICTURE_OF, type: 'text', reads: [], how: 'pass' }],
            rowPreserving: false,
        };
    },
    compile(body, before, from, ctx) {
        const o = body as PictureBody;
        const have = haveOf(ctx, before);
        const period = PERIOD_SQL;
        const sql = `SELECT ("id" || '@' || to_char(${period}, 'YYYY-MM-DD')) AS "id", "created_at", "updated_at", "created_by"`
            + `${have.map((c) => `, ${qi(c)}`).join('')}, ${period} AS ${qi(PICTURE_PERIOD)}, CAST("id" AS text) AS ${qi(PICTURE_OF)} FROM ${qi(from)}`;
        return { sql, params: [o.every, o.every], columns: [...have, PICTURE_PERIOD, PICTURE_OF] };
    },
    needs(_body, before, after) {
        const there = new Set((before.columns ?? []).map((c) => c.key));
        return new Set([...after].filter((k) => there.has(k)));
    },
};

/** The picture step of a model table's recipe (its last step), or null. */
export function pictureOf(table: unknown): PictureBody | null {
    const steps = isObject(table) && isObject(table.recipe) && Array.isArray(table.recipe.steps) ? table.recipe.steps : [];
    const last = steps[steps.length - 1];
    return isObject(last) && Object.keys(last).length === 1 && isObject(last.picture) && PICTURE_EVERY.includes(String(last.picture.every)) ? last.picture as PictureBody : null;
}
