/**
 * The `measures` option of the table lookup (tableLookup.mts): the numbers of an App Studio app's
 * measures, read by the same person under the same access, instead of rows.
 */

import { isObj } from './tableLookupShape.mts';
import type { LookupTarget, Obj, Row } from './tableLookupShape.mts';

/**
 * `measures`: the numbers of the app's measures as the same person reads them, instead of rows.
 * A refusal of the query (a measure the table does not offer, a path the role may not read) is the answer.
 */
export async function measuresLookup(target: LookupTarget, query: unknown): Promise<{ output: Obj; rows: Row[] }> {
    if (!target.measures) return { output: { error: 'This table has no measures: measures belong to the data model of an App Studio app.' }, rows: [] };
    if (!isObj(query)) return { output: { error: 'measures is { measures: [keys], by?, filters?, params? }.' }, rows: [] };
    // Only the measures this table offers (the target decides which: for an AI step, those over its listed tables).
    const asked = Array.isArray(query.measures) ? query.measures : [];
    const other = asked.find((k) => typeof k !== 'string' || !target.measures?.keys.includes(k));
    if (other !== undefined) return { output: { error: `unknown measure: ${String(other)}`, measures: target.measures.keys }, rows: [] };
    try {
        const out = await target.measures.read({ kind: 'measures', measures: query.measures, by: query.by, filters: query.filters, params: query.params, limit: 200 });
        return { output: out, rows: Array.isArray(out.rows) ? out.rows as Row[] : [] };
    } catch (err) {
        const e = err as { status?: unknown; message?: unknown };
        if (e.status === 422 || e.status === 409) return { output: { error: String(e.message), measures: target.measures.keys }, rows: [] };
        throw err;
    }
}
