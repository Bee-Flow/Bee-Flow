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

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

const groupMinimum = () => envInt('STUDIO_WH_GROUP_MIN_UPSTREAM_MINUTES', 15, { min: 0 });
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

type Group = { table: Obj; sources: Obj[] };

/** Traverse the same dependencies for the owner-facing settings and for save validation. */
function groupedInputs(model: unknown, minMinutes: number): Group[] {
    if (!isObject(model) || !(minMinutes > 0)) return [];
    const tables = arr(model.tables).filter(isObject);
    const byName = new Map<string, Obj>();
    for (const table of tables) {
        if (typeof table.key === 'string') byName.set(table.key, table);
        if (typeof table.id === 'string') byName.set(table.id, table);
    }
    const sourceOf = new Map<unknown, Obj>();
    for (const c of arr(model.connectors)) if (isObject(c) && isObject(c.load)) sourceOf.set(c.load.target, c);
    const out: Group[] = [];
    for (const table of tables) {
        const recipe = isObject(table.recipe) ? table.recipe : null;
        if (table.layer !== 'model' || !recipe || !groups(recipe) || !afterUpstream(table, recipe)) continue;
        const sources = rawInputs(table, byName).map((raw) => sourceOf.get(raw.id)).filter(isObject);
        out.push({ table, sources });
    }
    return out;
}

export type GroupSchedule = { minutes: number; table: string };

/** One affected table is enough to explain the minimum next to each source's schedule. */
export function groupSchedules(model: unknown, minutes = groupMinimum()): Map<string, GroupSchedule> {
    const limits = new Map<string, GroupSchedule>();
    for (const { table, sources } of groupedInputs(model, minutes)) {
        for (const source of sources) {
            if (typeof source.id === 'string' && !limits.has(source.id)) {
                limits.set(source.id, { minutes, table: String(table.name || table.key) });
            }
        }
    }
    return limits;
}

function sentenceOf({ table, sources }: Group, minMinutes: number): string | null {
    for (const source of sources) {
        const every = everyOf(source);
        if (every === null || every >= minMinutes) continue;
        const how = every === 0 ? 'takes pushed events all the time' : `loads every ${every} minute${every === 1 ? '' : 's'}`;
        return `The table "${String(table.name || table.key)}" groups its rows and refreshes after its input loads, but the source "${String(source.name || source.id)}" ${how}. `
            + `Until refreshes by period exist this is only allowed for a source that loads every ${minMinutes} minutes or less often: `
            + 'let the table refresh on a schedule instead, or load the source less often (STUDIO_WH_GROUP_MIN_UPSTREAM_MINUTES sets the limit).';
    }
    return null;
}

/** One sentence per grouping whose upstream schedule is too frequent. */
export function groupNearLiveErrors(model: unknown, minMinutes = groupMinimum()): string[] {
    return groupedInputs(model, minMinutes).flatMap((group) => sentenceOf(group, minMinutes) ?? []);
}
