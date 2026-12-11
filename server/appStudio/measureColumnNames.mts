/**
 * The name of each split column of a measure answer, as a person reads it: the field the split is
 * by ("Closed", "Customer › Region"). A measure column already carries its measure's name. A table
 * or grid without columns of its own shows these as its headers instead of `closed_on_month`.
 *
 *   namedSplitColumns(model, query, columns)   the columns, each split column with its `name`
 *
 * Only the answer's description changes: the statement, its rows and its cache key do not.
 */

import { measuresOf } from '../core/dataEngine/measures/measureCalc.mts';
import { ANY_HOPS, findTable, walkPath, type Model } from '../core/dataEngine/measures/measurePaths.mts';
import type { MeasureColumn } from '../core/dataEngine/measures/measureCompiler.mts';
import { OTHERS_COLUMN } from '../core/dataEngine/measures/topN.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The measure key an entry of `measures` reads. */
const entryKey = (e: unknown): string | null => (typeof e === 'string' ? e : isObject(e) && typeof e.measure === 'string' ? e.measure : null);

/** A path from `table` in the names of its fields ("Customer › Region"), or null when it does not walk. */
function pathName(model: Model, tableRef: unknown, path: string): string | null {
    const table = findTable(model, tableRef);
    if (!table) return null;
    const walked = walkPath(model, table, path, ANY_HOPS);
    if ('error' in walked) return null;
    const named = (f: { key?: string } & Obj): string => (typeof f.name === 'string' && f.name ? f.name : String(f.key ?? ''));
    return [...walked.hops.map((h) => named(h.field as Obj)), named(walked.field as Obj)].join(' › ');
}

/** `columns` with a `name` on every split column whose field the model names. */
export function namedSplitColumns(model: unknown, query: unknown, columns: MeasureColumn[]): MeasureColumn[] {
    const q = isObject(query) ? query : {};
    const entries = (Array.isArray(q.by) ? q.by : []).filter(isObject);
    const first = (Array.isArray(q.measures) ? q.measures : []).map(entryKey).find((k): k is string => !!k);
    const table = measuresOf(model).find((m) => m.key === first)?.table;
    if (!entries.length || table === undefined) return columns;
    let at = 0;
    return columns.map((c) => {
        if (c.kind !== 'by' || c.key === OTHERS_COLUMN) return c;
        const e = entries[at++];
        const path = e ? (typeof e.date === 'string' ? e.date : typeof e.path === 'string' ? e.path : typeof e.field === 'string' ? e.field : null) : null;
        const name = path ? pathName(model as Model, table, path) : null;
        return name ? { ...c, name } : c;
    });
}
