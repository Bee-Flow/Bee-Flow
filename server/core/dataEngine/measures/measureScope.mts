/**
 * Measures within a set of tables: what an AI step that lists its tables (`lookupTables`) may read
 * of an app's measures. A step reads no more than its owner listed for it, numbers included.
 *
 *   measuresWithin(model, fact, allowed)   the keys of the measures over `fact` whose every table
 *                                          (along their paths, and through their calculations) is
 *                                          in `allowed`
 *   queryOutside(model, fact, query, allowed)  why a query's `by` or `filters` reach a table
 *                                          outside `allowed`, or null
 *
 * Tables are named by id (by key for one without), so a measure that names its table by key and
 * a step that lists it by id agree.
 */

import { measuresOf, isCalc, baseMeasuresOf, type Measure } from './measureCalc.mts';
import { pathsRead } from './measureAccess.mts';
import { ANY_HOPS, findTable, tableIdentity, walkPath, type Model, type Table } from './measurePaths.mts';

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const idOf = (t: Table): string => String(t.id ?? t.key);

/** The tables a path from `from` passes through; null when it does not walk. */
function tablesAlong(model: Model, from: Table, path: unknown): string[] | null {
    const walked = walkPath(model, from, path, ANY_HOPS);
    return 'error' in walked ? null : walked.hops.map((h) => idOf(h.to));
}

/** Does a base measure read only `fact` and tables in `allowed`? */
function baseWithin(model: Model, m: Measure, fact: Table, allowed: ReadonlySet<string>): boolean {
    if (tableIdentity(model, m.table) !== idOf(fact)) return false;
    return pathsRead(m).every((p) => {
        const along = tablesAlong(model, fact, p);
        return along !== null && along.every((id) => allowed.has(id));
    });
}

/** The keys of the measures over `fact` that read nothing outside `allowed` (table ids). */
export function measuresWithin(model: unknown, fact: Table, allowed: ReadonlySet<string>): string[] {
    const all = measuresOf(model).filter((m) => typeof m.key === 'string');
    const byKey = new Map(all.map((m) => [m.key as string, m]));
    return all.filter((m) => {
        const bases = isCalc(m) ? [...baseMeasuresOf(m.key as string, all)].map((k) => byKey.get(k)) : [m];
        return bases.length > 0 && bases.every((b) => !!b && baseWithin(model as Model, b, fact, allowed));
    }).map((m) => m.key as string);
}

/** Why `query` splits or filters through a table outside `allowed`, or null. */
export function queryOutside(model: unknown, fact: Table, query: unknown, allowed: ReadonlySet<string>): string | null {
    if (!isObject(query)) return null;
    const entries = [
        ...(Array.isArray(query.by) ? query.by : []).filter(isObject).map((b) => b.date ?? b.path ?? b.field),
        ...(Array.isArray(query.filters) ? query.filters : []).filter(isObject).map((f) => f.path ?? f.field),
    ];
    for (const path of entries) {
        const along = tablesAlong(model as Model, fact, path);
        // A path that does not walk is the compiler's to refuse, with its own sentence.
        const outside = along ? along.find((id) => !allowed.has(id)) : undefined;
        if (outside !== undefined) {
            const table = findTable(model as Model, outside);
            return `"${String(path)}" reads the table "${String(table?.key ?? outside)}", which this step does not list in its tables`;
        }
    }
    return null;
}
