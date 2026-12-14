/**
 * What the recipe compiler decides before it writes SQL (queryCompilerRecipe.mts), from the lineage
 * of every step:
 *
 *   READ ONLY WHAT IS USED. Going back from the output (the declared fields, and in a preview the
 *   columns of the last sort), every step says which columns of the step before it reads (`needs`);
 *   a step without that answer reads them all. The first read then selects only those columns of its
 *   table, a formula nobody reads is not computed, a merge brings only the columns read later.
 *
 *   FILTER AS EARLY AS POSSIBLE. A filter whose columns all pass unchanged from the first table (the
 *   same name, the same reads, not computed, the same type), behind steps that each give the same
 *   rows for such a filter before as after them (`passesFilter`: a column step, a formula, a sort, a
 *   merge that keeps the rows here), moves into the first read, where an index on the table serves
 *   it. Its own step then passes its rows on, so every step still has its CTE and its row count.
 *
 * LAYER: core/, pure.
 */

import { filterFields } from './filter.mts';
import { columnOf, isObject, keysOf, onlyColumnsOf, sameReads } from './shared.mts';
import type { NeedsOptions, Shape, StepKind } from './types.mts';

export type StepPart = { kind: string; body: unknown };

export type CompilePlan = {
    /** Per step, the columns a later step or the output reads of it. */
    keep: Array<Set<string>>;
    /** The filter bodies moved into the first read, in order. */
    pushed: unknown[];
    /** The steps whose filter moved into the first read. */
    moved: Set<number>;
};

/** Whether a column of a later shape is still the first table's own column, unchanged. */
function unchanged(shape: Shape, first: Shape, name: string): boolean {
    const col = columnOf(shape, name);
    const src = columnOf(first, name);
    return !!col && !!src && col.how === 'pass' && !col.computed && col.type === src.type && sameReads(col.reads, src.reads);
}

/** The filters that move into the first read (the header). */
function pushdown(parts: readonly StepPart[], kinds: readonly StepKind[], shapes: readonly Shape[]): { pushed: unknown[]; moved: Set<number> } {
    const pushed: unknown[] = [];
    const moved = new Set<number>();
    for (let i = 1; i < parts.length; i++) {
        const { kind, body } = parts[i];
        if (kind === 'filter' && isObject(body)) {
            const names = filterFields(body.filters);
            if (names.length && names.every((n) => unchanged(shapes[i - 1], shapes[0], n))) {
                pushed.push(body);
                moved.add(i);
                continue;
            }
        }
        // Past a step that changes which rows a filter keeps, no later filter moves.
        if (!kinds[i].passesFilter?.(body)) break;
    }
    return { pushed, moved };
}

/**
 * The plan of a recipe whose steps all checked: `end` is what the result must carry (the declared
 * fields, and the columns a preview orders by), or 'all' for every column of the last step.
 */
export function compilePlan(parts: readonly StepPart[], kinds: readonly StepKind[], shapes: readonly Shape[], end: ReadonlySet<string> | 'all', o: NeedsOptions): CompilePlan {
    const { pushed, moved } = pushdown(parts, kinds, shapes);
    const last = shapes.length - 1;
    const keep: Array<Set<string>> = new Array(parts.length);
    let need = end === 'all' ? new Set(keysOf(shapes[last])) : onlyColumnsOf(shapes[last], end);
    keep[last] = need;
    for (let i = last; i >= 1; i--) {
        const before = shapes[i - 1];
        const kind = kinds[i];
        if (moved.has(i)) need = onlyColumnsOf(before, need);
        else need = kind.needs ? kind.needs(parts[i].body, before, need, o) : new Set(keysOf(before));
        keep[i - 1] = need;
    }
    return { keep, pushed, moved };
}
