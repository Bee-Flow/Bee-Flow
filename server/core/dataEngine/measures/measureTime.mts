/**
 * Measures and time, beside the measure compilers:
 *
 *   PICTURES IN TIME (`pictureMeasure`). A sum or a count over a picture in time (a model table whose
 *   recipe ends in a `picture` step: stock per product per month) must not add the periods up: a
 *   month of 100 and a month of 120 is a stock of 120, not 220. Such a measure is read as the value of
 *   the LAST period in each group (semi-additive): the rows of the latest `period` per group count,
 *   the others do not (measureParts.mts baseColumns, `agg.lastPeriod`). Split by month, every month
 *   shows its own picture; split by quarter, the last month of it; without a date split, the latest.
 *
 *   AS IT WAS THEN (`asOfField`). A base measure with `asOf: "then"` (and its `dateField`) reads a
 *   changing value of a linked table of things with history as it was on the fact row's date
 *   (measurePaths.mts useHistory); without it, the value of now. The measures of one query read it
 *   one way: mixing them is refused, as is a different date field.
 *
 * LAYER: core/, pure.
 */

import { fail } from './measureFilters.mts';
import { findTable, type Model } from './measurePaths.mts';
import type { Measure } from './measureCalc.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The column of a picture in time that holds its period (recipeSteps/picture.mts PICTURE_PERIOD). */
const PERIOD = 'period';

/** Whether a table is a picture in time (its recipe ends in a `picture` step). */
export function isPicture(table: unknown): boolean {
    const steps = isObject(table) && isObject(table.recipe) && Array.isArray(table.recipe.steps) ? table.recipe.steps : [];
    const last = steps[steps.length - 1];
    return isObject(last) && Object.keys(last).length === 1 && isObject(last.picture);
}

/** A base measure as the compiler reads it: a sum or count over a picture in time takes the last period (the header). */
export function pictureMeasure(model: Model, m: Measure): Measure {
    const agg = isObject(m.agg) ? m.agg : null;
    if (!agg || (agg.fn !== 'sum' && agg.fn !== 'count') || !isPicture(findTable(model, m.table))) return m;
    return { ...m, agg: { ...agg, fn: 'last', orderBy: PERIOD, per: [], lastPeriod: true } as Measure['agg'] };
}

/** The date field the measures of a query read a changing value by, or null for the value of now (the header). */
export function asOfField(bases: readonly Measure[]): string | null {
    const then = bases.filter((m) => (m as Obj).asOf === 'then');
    if (!then.length) return null;
    if (then.length !== bases.length) fail('these measures read a changing value differently (as it was then, and as it is now); ask them in separate queries');
    const fields = new Set(then.map((m) => String(m.dateField ?? '')));
    if (fields.size !== 1 || fields.has('')) fail('measures that read a changing value as it was then share one date field');
    return [...fields][0];
}
