/**
 * What the assistant may ask of a recipe it reads or proposes: the same rule as every other read
 * of rows (maskedReadGuard.mts) applied to the steps. A column that holds a person's value reaches
 * the model as a profile only, so a step that filters, joins, de-duplicates or groups on one would
 * tell its values by the rows that stay, just as a filter or a group on it in a query would; and a
 * formula over one could turn its value into anything a count or a profile then tells
 * (`case when email = '…' then 1 end`, `left(name, 3)`).
 *
 *   rowReads    the input columns that decide which rows a recipe keeps (a filter, a join key, a
 *               de-duplication), followed through derived columns by their lineage
 *   group keys  the input columns behind each column the rows are grouped by
 *   figures     the input columns behind a sum, average, smallest or largest, and behind a count of
 *               a computed column (a plain count is fine: it answers how many)
 *   formulas    the input columns a computed column reads (a derive, a conditional, a window, a
 *               retype: how 'derived'), made or changed by a step the assistant supplies: a step the
 *               saved recipe of the table does not hold as it is (the whole step compared). The
 *               owner's own saved steps stay readable: their columns are personal by lineage and
 *               masked, counts of them included (personalKeys.mts)
 *
 * Every step counts, also one whose columns a later step drops (planRecipe's shapes). The columns
 * are the roots a recipe reads, through any chain of model tables: personalFieldsOf follows the
 * recipe lineage of a model table that reads a model table, so there is no second walk here.
 *
 * A column counts as personal by personalFieldsOf (personalKeys.mts): the person columns of the
 * raw tables and every column whose lineage reads one. A raw table the owner let the person values
 * of reach the model (aiValues.mts) masks nothing of its own, so nothing of it is refused.
 */

import { planRecipe, type Column, type Shape } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { maskedFieldsOf, maskedRefusal, type MaskedRefusal } from './maskedReadGuard.mts';
import type { PayloadDeps } from './aiDataPayload.mts';
import { COUNTS, computedColumn, tableOf } from './personalKeys.mts';

type Obj = Record<string, unknown>;
type Draft = Obj & { appId?: string | null; userId?: string; dataModel?: unknown };
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A step as text with its keys sorted, so the same step written in another key order is the same step. */
const stepText = (step: unknown): string => JSON.stringify(step, (_k, v: unknown) => (isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
const columnText = (c: Column): string => JSON.stringify([c.key, c.how, c.type, c.reads, c.computed === true]);

/**
 * The computed columns (how 'derived') that the steps of `candidate` the saved steps do not hold as
 * they are make, or change from what the step before held: a new formula, a condition, a window, a
 * retype. `shapes` are the candidate's shapes, one per step.
 */
function suppliedColumns(candidate: Obj, shapes: readonly Shape[], saved: readonly unknown[]): Column[] {
    const kept = new Set(saved.map(stepText));
    const steps = isObject(candidate.recipe) && Array.isArray(candidate.recipe.steps) ? candidate.recipe.steps : [];
    return steps.flatMap((step, i) => {
        if (kept.has(stepText(step)) || !shapes[i]) return [];
        const before = new Set((i > 0 && shapes[i - 1] ? shapes[i - 1].columns : []).map(columnText));
        return shapes[i].columns.filter((c) => c.how === 'derived' && !before.has(columnText(c)));
    });
}

/**
 * The input columns of a recipe a model could learn values of by what the recipe keeps, groups,
 * counts or computes, as table.column pairs; `saved`: the saved steps of the table (the header).
 */
export function keptByReads(model: unknown, candidate: Obj, saved: readonly unknown[] = []): Array<{ table: string; field: string }> {
    const plan = planRecipe(model, candidate);
    if (plan.errors.length || !plan.shape) return [];
    const made = plan.shapes.flatMap((shape) => shape.columns);
    const groupKeys = made.filter((c) => c.how === 'group_key').flatMap((c) => c.reads);
    // A sum, average, smallest or largest of a personal column answers a value of it; a count answers how many, unless it counts a formula.
    const figures = made.filter((c) => c.how === 'aggregate' && (!COUNTS.has(String(c.agg ?? '')) || computedColumn(model, c))).flatMap((c) => c.reads);
    const formulas = suppliedColumns(candidate, plan.shapes, saved).flatMap((c) => c.reads);
    return [...plan.shape.rowReads, ...groupKeys, ...figures, ...formulas];
}

/**
 * The refusal of a recipe whose steps filter, join, de-duplicate, group, count a formula or, in a
 * step the assistant supplies, compute a column from a masked column (the header), or null. `candidate` is the table the steps make
 * (candidateOf, modelTables.mts); `saved` the saved steps of that table, if it has some.
 */
export async function recipeReadRefusal(draft: Draft, model: unknown, candidate: Obj, deps?: Pick<PayloadDeps, 'optedIn'>, saved: readonly unknown[] = []): Promise<MaskedRefusal | null> {
    const hits = new Set<string>();
    const masked = new Map<string, Awaited<ReturnType<typeof maskedFieldsOf>>>();
    for (const read of keptByReads(model, candidate, saved)) {
        const table = tableOf(model, read.table);
        if (!table) continue;
        if (!masked.has(read.table)) masked.set(read.table, await maskedFieldsOf(draft, model, table, deps));
        if (Object.hasOwn(masked.get(read.table) as object, read.field)) hits.add(read.field);
    }
    return hits.size ? maskedRefusal([...hits]) : null;
}
