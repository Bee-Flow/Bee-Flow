/**
 * Which model tables a refresh may update IN PARTS, and the SQL that tells where a source row
 * belongs. The refresh itself (appStudio/warehouse/refreshParts.mts) decides at run time whether
 * it does (the table is large, few rows changed, nothing else moved); this module answers whether
 * the recipe allows it at all, from its steps alone.
 *
 * THE RULE. A recipe qualifies when every row of the model table depends on a bounded set of rows
 * of ONE raw table that a key identifies, so the rows that changed since the last refresh say which
 * rows of the model table to make again:
 *
 *   - it starts from a raw table (`from`): its rows carry the run that last changed them (`_bf_run`)
 *     and a deletion time, so the changed rows, the deleted ones too, can be found. A model table or
 *     an app table keeps no such marks: rebuilt whole.
 *   - every other step keeps each row on its own (filter, derive, retype, keep, rename, conditional,
 *     sort, and unpivot, whose rows carry their source row's id before a colon), or brings columns
 *     from another raw table read whole (a join that keeps the rows here: all, matched, unmatched).
 *     When the joined table changed since the last refresh, the refresh is whole (decided at run time).
 *   - AT MOST ONE step makes a row from several rows by a key (`part`): group (by its `by`), table
 *     of things (entity, by its `key`) or the newest row per key (dedupe, by its `by`). Every source
 *     row then belongs to exactly one key; a refresh makes again only the keys the changed rows had
 *     before (kept in a map of source row to key) and have now. Steps before and after it keep rows
 *     on their own as above. With unpivot beside it the rows reaching the key step are no source rows,
 *     so such a recipe is rebuilt whole.
 *   - anything else is rebuilt whole: a union (two sources of rows), a join that adds the rows there
 *     (`both`), a join to a model table or an app table, a second key step, a step kind this module
 *     does not know. A later step over rows in order (a running total, a rank) belongs here only
 *     with a partition by key, and is rebuilt whole until it says so.
 *
 * THE KEY OF A ROW is the id the key step gives the row it makes: the keyed digest of the key values
 * (recipeSteps/group.mts keyedIdSql), `gr_` for a group and `en_` for a table of things, so the key a
 * source row belongs to IS the id of the model row it makes. A dedupe keeps a source row's id; its
 * key is the same digest with `dd_`. A key holds no value, only that digest with the table's secret.
 *
 * LAYER: core/, pure.
 */

import { isModelTable } from './dataModel/warehouseWords.mts';
import { compileRecipePrefix, planRecipe, type CompileOptions } from './queryCompilerRecipe.mts';
import { entityKeySql, isTextKey } from './recipeSteps/entity.mts';
import { keyedIdSql } from './recipeSteps/group.mts';
import { isObject, qi, type Obj } from './recipeSteps/shared.mts';
import type { Shape } from './recipeSteps/types.mts';

/** The steps that keep each row on its own and read nothing else. */
const ROW_STEPS: ReadonlySet<string> = new Set(['filter', 'derive', 'retype', 'keep', 'rename', 'conditional', 'sort']);
/** The steps that make one row per key, with the key's column list in their body. */
const KEY_STEPS: Readonly<Record<string, { field: 'by' | 'key'; prefix: 'gr_' | 'en_' | 'dd_' }>> = Object.freeze({
    group: { field: 'by', prefix: 'gr_' },
    entity: { field: 'key', prefix: 'en_' },
    dedupe: { field: 'by', prefix: 'dd_' },
});

export type KeyStep = { index: number; kind: 'group' | 'entity' | 'dedupe'; key: string[] };

/** Why a recipe is rebuilt whole, by its steps (a code; refreshParts.mts has the sentences). */
export type RecipeWholeReason = 'recipe_invalid' | 'not_raw' | 'union' | 'join_both' | 'join_not_raw' | 'two_keys' | 'unpivot_and_key' | 'unknown_step';

export type IncrementalPlan =
    | {
        ok: true;
        /** The raw table it starts from. */
        from: { id: string; key: string };
        /** The raw tables its joins read whole (by id): a change there makes the refresh whole. */
        joined: string[];
        /** The step that makes a row per key, or null: every row of the model table is one source row. */
        part: KeyStep | null;
        /** The model rows carry their source row's id before a colon (unpivot). */
        splitIds: boolean;
    }
    | { ok: false; reason: RecipeWholeReason; step?: number };

const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);

function stepParts(step: unknown): { kind: string; body: unknown } | null {
    if (!isObject(step)) return null;
    const keys = Object.keys(step);
    return keys.length === 1 ? { kind: keys[0], body: step[keys[0]] } : null;
}

/** The table a step names, as the recipe resolves it (by id or key), or null. */
function tableNamed(model: unknown, self: Obj, ref: unknown): Obj | null {
    return tablesOf(model).find((t) => t.id !== self.id && (t.id === ref || t.key === ref)) ?? null;
}

const isRaw = (t: Obj | null): t is Obj => !!t && t.layer === 'raw' && typeof t.id === 'string' && typeof t.key === 'string';

type Walk = { joined: string[]; part: KeyStep | null; unpivot: boolean };

/** What one step after the first does to the plan, or the reason the recipe is rebuilt whole. */
function stepOf(model: unknown, table: Obj, i: number, step: { kind: string; body: unknown }, walk: Walk): RecipeWholeReason | null {
    if (ROW_STEPS.has(step.kind)) return null;
    if (step.kind === 'unpivot') { walk.unpivot = true; return null; }
    if (step.kind === 'union') return 'union';
    if (step.kind === 'join') {
        const body = isObject(step.body) ? step.body : {};
        if (body.rows === 'both') return 'join_both';
        const other = tableNamed(model, table, body.table);
        if (!isRaw(other)) return 'join_not_raw';
        if (!walk.joined.includes(String(other.id))) walk.joined.push(String(other.id));
        return null;
    }
    const keyed = KEY_STEPS[step.kind];
    if (!keyed) return 'unknown_step';
    if (walk.part) return 'two_keys';
    const body = isObject(step.body) ? step.body : {};
    const key = Array.isArray(body[keyed.field]) ? (body[keyed.field] as unknown[]).map(String) : [];
    walk.part = { index: i, kind: step.kind as KeyStep['kind'], key };
    return null;
}

/** Whether a model table's recipe may be refreshed in parts (the header says the rule). */
export function incrementalPlan(model: unknown, table: unknown): IncrementalPlan {
    if (!isObject(table) || !isModelTable(table) || !isObject(table.recipe)) return { ok: false, reason: 'recipe_invalid' };
    const plan = planRecipe(model, table);
    if (plan.errors.length || !plan.shape) return { ok: false, reason: 'recipe_invalid' };
    const steps = (table.recipe.steps as unknown[]).map(stepParts);
    const first = steps[0];
    const from = first?.kind === 'from' ? tableNamed(model, table, first.body) : null;
    if (!isRaw(from)) return { ok: false, reason: 'not_raw', step: 0 };
    const walk: Walk = { joined: [], part: null, unpivot: false };
    for (let i = 1; i < steps.length; i++) {
        const step = steps[i];
        const reason = step ? stepOf(model, table, i, step, walk) : 'unknown_step';
        if (reason) return { ok: false, reason, step: i };
    }
    if (walk.part && walk.unpivot) return { ok: false, reason: 'unpivot_and_key', step: walk.part.index };
    return { ok: true, from: { id: String(from.id), key: String(from.key) }, joined: walk.joined, part: walk.part, splitIds: walk.unpivot };
}

/** The SQL of the key a row reaching the key step belongs to: the id the step gives the row it makes (the header). */
export function partKeySql(part: KeyStep, before: Shape, keyHex: string): { sql: string; params: string[] } {
    const prefix = KEY_STEPS[part.kind].prefix;
    const cols = part.kind === 'entity' ? part.key.map((k) => entityKeySql(k, isTextKey(before, k))) : part.key.map(qi);
    return keyedIdSql(prefix, cols, keyHex);
}

/**
 * The statement that answers, per row of the first table that reaches the key step, its id (`src`)
 * and the key it belongs to (`part`), for the rows `opts.restrict` keeps. Needs `opts.rowIdKey`.
 */
export function compilePartKeys(model: unknown, table: unknown, part: KeyStep, opts: CompileOptions): { sql: string; params: unknown[] } {
    const key = opts.rowIdKey?.();
    if (!key) throw new Error('The keys of a refresh in parts need the secret of the table (rowIdKey).');
    const prefix = compileRecipePrefix(model, table, part.index, part.key, opts);
    const id = partKeySql(part, prefix.shape, key);
    return { sql: `${prefix.with} SELECT "id" AS "src", ${id.sql} AS "part" FROM ${qi(prefix.from)}`, params: [...prefix.params, ...id.params] };
}
