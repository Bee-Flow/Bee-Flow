/**
 * The placeholders of a code component's query (`{ "param": "<name>" }`, filled by the broker
 * from what the code passes) and the keys each kind of query reads.
 *
 *   PARAM_SAMPLE                   a neutral value per parameter type: what a placeholder stands
 *                                  for while a query is checked or read without its code
 *   withSampleParams(value, params) the query with every declared placeholder replaced by the
 *                                  neutral value of its type (an undeclared one by null)
 *   RECORDS_QUERY_KEYS             the keys the broker reads from a records query; any other key
 *                                  would be dropped on the way to the read
 *   MEASURES_QUERY_FOREIGN_KEYS    keys of a records read that a measures query does not take
 *                                  (the measure compiler refuses any other unknown key itself)
 */

import { isObject } from './codeComponents.mts';

type Obj = Record<string, unknown>;

export const PARAM_SAMPLE: Readonly<Record<string, unknown>> = Object.freeze({ string: '', number: 0, boolean: false, date: '2000-01-01', cursor: '' });

export const RECORDS_QUERY_KEYS: readonly string[] = Object.freeze(['kind', 'tableId', 'filter', 'search', 'sort', 'limit']);
export const MEASURES_QUERY_FOREIGN_KEYS: readonly string[] = Object.freeze(['filter', 'tableId', 'search']);

/** `{ "param": "<name>" }` and nothing else. */
export function isPlaceholder(v: unknown): v is { param: string } {
    return isObject(v) && Object.keys(v).length === 1 && typeof v.param === 'string';
}

/** The query with each placeholder replaced by the neutral value of its declared type. */
export function withSampleParams(value: unknown, params: unknown, depth = 0): unknown {
    if (depth > 8 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => withSampleParams(v, params, depth + 1));
    if (isPlaceholder(value)) {
        const type = isObject(params) && Object.hasOwn(params, value.param) ? String(params[value.param]) : null;
        return type !== null && Object.hasOwn(PARAM_SAMPLE, type) ? PARAM_SAMPLE[type] : null;
    }
    const out: Obj = {};
    for (const [k, v] of Object.entries(value as Obj)) out[k] = withSampleParams(v, params, depth + 1);
    return out;
}
