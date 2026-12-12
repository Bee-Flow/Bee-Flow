/**
 * Until refreshes by period exist, a model table that GROUPS its input and refreshes right after
 * its input loads (`refresh: "after_upstream"`) is refused when a source it reads from loads more
 * often than STUDIO_WH_GROUP_MIN_UPSTREAM_MINUTES (default 15; 0 = no gate). Recalculating groups
 * without knowing the old value of a row that moved from one group to another loses the old group,
 * and a source that loads every minute (or one that pushes) makes that happen all the time.
 * The sentence says which table, which source and what to do. The gate goes when refreshes by
 * period land.
 *
 * Pure: no imports of the stores. The model table's recipe is read by the words the plan gives it:
 * `recipe.steps` with `from`, `join.table`, `union`, `group`; `recipe.refresh` (or `table.refresh`).
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The names of the tables a recipe reads (a table by key or by id). */
function inputsOf(recipe: Obj): string[] {
    const out: string[] = [];
    for (const step of arr(recipe.steps)) {
        if (!isObject(step)) continue;
        if (typeof step.from === 'string') out.push(step.from);
        if (isObject(step.join) && typeof step.join.table === 'string') out.push(step.join.table);
        const union = step.union;
        if (Array.isArray(union)) out.push(...union.filter((u): u is string => typeof u === 'string'));
        else if (isObject(union) && typeof union.table === 'string') out.push(union.table);
    }
    return out;
}

const groups = (recipe: Obj): boolean => arr(recipe.steps).some((s) => isObject(s) && s.group !== undefined);
const afterUpstream = (table: Obj, recipe: Obj): boolean => (recipe.refresh ?? table.refresh) === 'after_upstream';

/** How often a source loads, in minutes: 0 for a push source (it loads as events come), the schedule otherwise, null without one. */
function everyOf(source: Obj): number | null {
    const load = isObject(source.load) ? source.load : null;
    if (!load) return null;
    if (load.strategy === 'push') return 0;
    return isObject(load.schedule) && Number(load.schedule.everyMinutes) > 0 ? Number(load.schedule.everyMinutes) : null;
}

/** The raw tables a model table reads, through the model tables between (each table once). */
function rawInputs(table: Obj, byName: Map<string, Obj>, seen = new Set<Obj>()): Obj[] {
    if (seen.has(table)) return [];
    seen.add(table);
    const recipe = isObject(table.recipe) ? table.recipe : {};
    const out: Obj[] = [];
    for (const name of inputsOf(recipe)) {
        const input = byName.get(name);
        if (!input) continue;
        if (input.layer === 'model') out.push(...rawInputs(input, byName, seen));
        else out.push(input);
    }
    return out;
}

/** The sentence for one group model that refreshes after a source that loads too often, or null. */
function sentenceOf(table: Obj, byName: Map<string, Obj>, sourceOf: Map<unknown, Obj>, minMinutes: number): string | null {
    const recipe = isObject(table.recipe) ? table.recipe : null;
    if (table.layer !== 'model' || !recipe || !groups(recipe) || !afterUpstream(table, recipe)) return null;
    for (const raw of rawInputs(table, byName)) {
        const source = sourceOf.get(raw.id);
        const every = source ? everyOf(source) : null;
        if (!source || every === null || every >= minMinutes) continue;
        const how = every === 0 ? 'takes pushed events all the time' : `loads every ${every} minute${every === 1 ? '' : 's'}`;
        return `The table "${String(table.name || table.key)}" groups its rows and refreshes after its input loads, but the source "${String(source.name || source.id)}" ${how}. `
            + `Until refreshes by period exist this is only allowed for a source that loads every ${minMinutes} minutes or less often: `
            + 'let the table refresh on a schedule instead, or load the source less often (STUDIO_WH_GROUP_MIN_UPSTREAM_MINUTES sets the limit).';
    }
    return null;
}

/** One sentence per group model that refreshes after a source that loads more often than `minMinutes`. */
export function groupNearLiveErrors(model: unknown, minMinutes: number): string[] {
    if (!isObject(model) || !(minMinutes > 0)) return [];
    const tables = arr(model.tables).filter(isObject);
    const byName = new Map<string, Obj>();
    for (const table of tables) {
        if (typeof table.key === 'string') byName.set(table.key, table);
        if (typeof table.id === 'string') byName.set(table.id, table);
    }
    const sourceOf = new Map<unknown, Obj>();
    for (const c of arr(model.connectors)) if (isObject(c) && isObject(c.load)) sourceOf.set(c.load.target, c);
    return tables.flatMap((t) => sentenceOf(t, byName, sourceOf, minMinutes) ?? []);
}
