/**
 * A saved dataset that is a measure query: { kind: 'measures', measures, by?, filters?, params?,
 * sort?, limit?, range?, topN? } as its descriptor, read by appStudio/measureRead.mts for each
 * viewer. An entry of measures is a key or { measure, variant?, share?, ignore?, as? }
 * (core/dataEngine/measures/measureVariants.mts).
 *
 *   isMeasureDescriptor(descriptor)               is it one?
 *   measureDescriptorErrors(model, descriptor)    why it cannot be saved: the compiler's own
 *                                                 sentences, compiled as the owner (empty: fine)
 *   measureDatasetQuery(descriptor, params)       the query a read runs: the binding's parameter
 *                                                 values over the descriptor's own (a calculation's
 *                                                 parameters, by name)
 *
 * The builder (app_upsert_dataset) and the dataset routes save it only when it compiles; the
 * read (dataReadRunner.runSavedDataset) runs it under the viewer's access, like a measures binding.
 */

import { compileMeasureQuery, type MeasureQuery } from '../core/dataEngine/measures/measureCompiler.mts';

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const QUERY_KEYS = ['measures', 'by', 'filters', 'params', 'sort', 'limit', 'range', 'topN'] as const;

export function isMeasureDescriptor(descriptor: unknown): descriptor is Obj {
    return isObject(descriptor) && descriptor.kind === 'measures';
}

/** A descriptor's own parameter values by name: { name: value }, or the declared list [{name, default}]. */
export function descriptorParams(descriptor: Obj): Obj {
    const own = descriptor.params;
    if (isObject(own)) return own;
    if (!Array.isArray(own)) return {};
    const out: Obj = {};
    for (const p of own) if (isObject(p) && typeof p.name === 'string' && p.default !== undefined) out[p.name] = p.default;
    return out;
}

/** The query of a descriptor, with the binding's parameter values over its own. */
export function measureDatasetQuery(descriptor: Obj, params?: unknown): MeasureQuery {
    const query: Obj = { kind: 'measures' };
    for (const key of QUERY_KEYS) if (key !== 'params' && descriptor[key] !== undefined) query[key] = descriptor[key];
    const values = { ...descriptorParams(descriptor), ...(isObject(params) ? params : {}) };
    if (Object.keys(values).length) query.params = values;
    return query as MeasureQuery;
}

/** Why a measure descriptor cannot be saved over `model`; empty when it compiles. */
export function measureDescriptorErrors(model: unknown, descriptor: Obj): string[] {
    const extra = Object.keys(descriptor).filter((k) => k !== 'kind' && !(QUERY_KEYS as readonly string[]).includes(k));
    if (extra.length) return [`a measure dataset does not read ${extra.join(', ')}; it is { kind: "measures", ${QUERY_KEYS.join(', ')} }`];
    try {
        compileMeasureQuery(model, measureDatasetQuery(descriptor), { role: 'owner', viewer: {} });
        return [];
    } catch (err) {
        const e = err as { status?: unknown; message?: unknown };
        if (e.status === 422) return [String(e.message)];
        throw err;
    }
}
