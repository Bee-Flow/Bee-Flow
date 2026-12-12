/**
 * Which measures a role may not see: a pure function of the data model and a role.
 *
 * A measure is hidden from role R as soon as it reads anything that is hidden from R: its table
 * (R reads no row of it), a field through `agg.field`, a name in `agg.expr`, `agg.orderBy`,
 * `agg.per`, a `where` clause, `dateField`, any relation or field along a path, or, through a
 * calculation, another measure that is hidden. The same split as column rights
 * (columnRights.mts): in what a query returns a hidden measure is left out; named where it picks,
 * orders or ranks (a sort, a filter, the base of a variant) it is refused as an unknown measure.
 *
 * The owner sees every measure. `hiddenMeasuresByRole` is the input of the app's access contract:
 * a measure that becomes visible to a role is a widening there.
 */

import { createRequire } from 'node:module';
import { parseExpr, namesIn } from '../exprTree.mts';
import { measuresOf, isCalc, calcDeps, ROW_EXPR_OPTIONS, type Measure } from './measureCalc.mts';
import { ANY_HOPS, findTable, walkPath, type Model, type Table } from './measurePaths.mts';

const nodeRequire = createRequire(import.meta.url);
const { hiddenFields } = nodeRequire('../columnRights.mts') as { hiddenFields(tableMeta: unknown, role: unknown): Set<string> };
const { canRead } = nodeRequire('../accessFilter') as { canRead(table: Table, role: unknown): boolean };
const { PUBLIC_ROLE_KEY } = nodeRequire('../dataModel/vocabulary') as { PUBLIC_ROLE_KEY: string };

const OWNER_ROLE = 'owner';

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The paths (plain fields included) a base measure reads. */
export function pathsRead(m: Measure): string[] {
    const out = new Set<string>();
    const add = (v: unknown): void => { if (typeof v === 'string' && v) out.add(v); };
    const agg = isObject(m.agg) ? m.agg : {};
    add(agg.field);
    add(agg.orderBy);
    for (const p of Array.isArray(agg.per) ? agg.per : []) add(p);
    if (typeof agg.expr === 'string') {
        const r = parseExpr(agg.expr, ROW_EXPR_OPTIONS);
        if (r.ok) for (const n of namesIn(r.node)) add(n);
    }
    for (const c of Array.isArray(m.where) ? m.where : []) if (isObject(c)) { add(c.field); add(c.path); }
    add(m.dateField);
    return [...out];
}

/** May `role` read every table and field along `path` from `table`? */
function pathVisible(model: Model, table: Table, path: string, role: unknown): boolean {
    const walked = walkPath(model, table, path, ANY_HOPS);
    if ('error' in walked) return false;
    for (const hop of walked.hops) {
        if (hiddenFields(hop.from, role).has(String(hop.field.key))) return false;
        if (!canRead(hop.to, role)) return false;
    }
    return !hiddenFields(walked.table, role).has(String(walked.field.key));
}

function baseVisible(model: Model, m: Measure, role: unknown): boolean {
    const table = findTable(model, m.table);
    if (!table || !canRead(table, role)) return false;
    return pathsRead(m).every((p) => pathVisible(model, table, p, role));
}

/** The keys of the measures `role` may not see. Empty for the owner. */
export function hiddenMeasureKeys(model: unknown, role: unknown): Set<string> {
    const hidden = new Set<string>();
    if (role === OWNER_ROLE) return hidden;
    const measures = measuresOf(model).filter((m) => typeof m.key === 'string');
    const keys = new Set(measures.map((m) => m.key as string));
    for (const m of measures) {
        if (!isCalc(m) && !baseVisible(model as Model, m, role)) hidden.add(m.key as string);
    }
    // A calculation over a hidden measure is hidden; repeated until nothing changes.
    for (let grew = true; grew;) {
        grew = false;
        for (const m of measures) {
            const key = m.key as string;
            if (hidden.has(key) || !isCalc(m)) continue;
            if (calcDeps(m, keys).some((d) => hidden.has(d))) { hidden.add(key); grew = true; }
        }
    }
    return hidden;
}

/** Per role of the model and for the anonymous role: the measures it may not see, sorted. */
export function hiddenMeasuresByRole(model: unknown): Record<string, string[]> {
    const roles = isObject(model) && Array.isArray(model.roles)
        ? (model.roles as unknown[]).filter(isObject).map((r) => r.key).filter((k): k is string => typeof k === 'string')
        : [];
    const out: Record<string, string[]> = {};
    for (const role of [...new Set([...roles, PUBLIC_ROLE_KEY])]) out[role] = [...hiddenMeasureKeys(model, role)].sort();
    return out;
}

/**
 * The measures that a change of the model makes visible to a role that could not see them
 * before: { role: [keys] }, only roles with any. A widening the access contract asks to confirm.
 */
export function widenedMeasures(before: unknown, after: unknown): Record<string, string[]> {
    return widenedBetween(measureVisibility(before), measureVisibility(after));
}

/** What a version of the model shows of its measures: every key, and per role the hidden ones. Plain data, kept in the access contract. */
export type MeasureVisibility = { keys: string[]; hidden: Record<string, string[]> };

export function measureVisibility(model: unknown): MeasureVisibility {
    const keys = measuresOf(model).map((m) => m.key).filter((k): k is string => typeof k === 'string');
    return { keys: [...new Set(keys)].sort(), hidden: hiddenMeasuresByRole(model) };
}

/** widenedMeasures over two visibilities (a missing one shows nothing, so nothing widens from it). */
export function widenedBetween(before: MeasureVisibility | null | undefined, after: MeasureVisibility | null | undefined): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    if (!isObject(before) || !isObject(after)) return out;
    const keysBefore = new Set(Array.isArray(before.keys) ? before.keys : []);
    const was = isObject(before.hidden) ? before.hidden : {};
    for (const [role, hiddenNow] of Object.entries(isObject(after.hidden) ? after.hidden : {})) {
        const hiddenBefore = new Set(Array.isArray(was[role]) ? was[role] : []);
        // A measure that existed and was hidden, and is seen now.
        const widened = (after.keys || []).filter((k) => !hiddenNow.includes(k) && keysBefore.has(k) && hiddenBefore.has(k));
        if (widened.length) out[role] = widened.sort();
    }
    return out;
}
