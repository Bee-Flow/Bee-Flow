/**
 * A read the AI model asks for on a column it gets as a profile only (aiDataPayload.mts): a filter,
 * a sort, a search or a group on such a column answers yes or no, an order or a count about the
 * value itself, which tells the value as surely as reading it. Every AI data tool asks here before
 * it reads, and refuses with a sentence that says why:
 *
 *   app_query_data      the filter, sort, orderBy and search fields of the table it reads, and a
 *                       `<relation>.<field>` that ends on a personal field of the related table
 *   a saved dataset     app_query_data { datasetId } and app_upsert_dataset: its filters, groups,
 *                       sorts, and any aggregate but a count over such a column
 *   a measure query     app_query_measures and a measure dataset: a filter or a `by` group whose
 *                       path ends on such a column
 *   a measure           app_upsert_measure: its where, and any aggregate but a count over such a
 *                       column (by field or in its expression)
 *
 * Which columns: personalFieldsOf (personalKeys.mts), so a lookup, rollup, computed field or derive
 * target that carries a person's value counts as the person column it comes from. A table whose
 * values the owner let through (aiValues.mts) masks nothing of its own, so nothing of it is refused.
 */

import { referencedKeys } from '../../core/dataEngine/dataModel/computedDeps.mts';
import { measureEntryKeys } from '../../core/dataEngine/measures/measureEntry.mts';
import { ANY_HOPS, walkPath, type Model as MeasureModel, type Table as MeasureTable } from '../../core/dataEngine/measures/measurePaths.mts';
import { optInIdsOf, realPayloadDeps, type PayloadDeps } from './aiDataPayload.mts';
import { COUNTS, personalFieldsOf, queryOf, relationTarget, tableOf, type PersonalKinds } from './personalKeys.mts';
import { filterFields } from './relationReadGuard.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObject) : []);

export type MaskedRefusal = { error: string; code: 'masked_column'; _fixHint: string };
type Draft = Obj & { appId?: string | null; userId?: string; dataModel?: unknown };

/** The refusal of a read on these masked columns. */
export function maskedRefusal(names: readonly string[]): MaskedRefusal {
    const list = names.map((n) => `"${n}"`).join(', ');
    const verb = names.length > 1 ? 'hold' : 'holds';
    return {
        error: `${list} ${verb} personal data, which the AI model gets as a profile only. A filter, a sort, a search or a group on it would tell its values, so this read is refused.`,
        code: 'masked_column',
        _fixHint: `Leave ${list} out of the filter, sort, search and groups, and read the other columns. The app's owner can let these values through for this table in the Sources tab.`,
    };
}

/** The masked columns of a table: its personal fields (derived ones too), none when the owner let them through. */
export async function maskedFieldsOf(draft: Draft, model: unknown, table: Obj, deps: Pick<PayloadDeps, 'optedIn'> = realPayloadDeps()): Promise<PersonalKinds> {
    const kinds = personalFieldsOf(model, table);
    if (!Object.keys(kinds).length || !draft.appId || !draft.userId) return kinds;
    // An opt-in that cannot be read counts as none: the values stay masked.
    const opted = await deps.optedIn(draft.appId, draft.userId).catch(() => new Set<string>());
    return optInIdsOf(model, table).some((id) => opted.has(id)) ? {} : kinds;
}

/** Whether a field name of a read on `table` is masked: its own column, or `<relation>.<field>` of a related table. */
function isMasked(model: unknown, table: Obj, own: PersonalKinds, name: unknown): boolean {
    if (typeof name !== 'string' || !name) return false;
    const dot = name.indexOf('.');
    if (dot < 0) return Object.hasOwn(own, name);
    const target = relationTarget(model, table, name.slice(0, dot));
    return !!target && Object.hasOwn(personalFieldsOf(model, target), name.slice(dot + 1));
}

const sortFields = (sort: unknown, orderBy: unknown): unknown[] => [sort, ...(Array.isArray(orderBy) ? orderBy : [])]
    .filter(isObject).map((s) => s.field);

function refusalOf(hits: Iterable<string>): MaskedRefusal | null {
    const names = [...new Set(hits)];
    return names.length ? maskedRefusal(names) : null;
}

export type TableReads = { analysisFields?: readonly string[]; filter?: unknown; sort?: unknown; orderBy?: unknown; search?: unknown };

/** Refuse an analysis, filter, sort or search on a masked column. */
export async function tableReadRefusal(draft: Draft, model: unknown, table: Obj, reads: TableReads, deps?: Pick<PayloadDeps, 'optedIn'>): Promise<MaskedRefusal | null> {
    const own = await maskedFieldsOf(draft, model, table, deps);
    const search = isObject(reads.search) && Array.isArray(reads.search.fields)
        ? reads.search.fields.map((f) => (isObject(f) ? f.field : f)) : [];
    const named = [...(reads.analysisFields ?? []), ...filterFields(reads.filter, []), ...sortFields(reads.sort, reads.orderBy), ...search];
    return refusalOf(named.filter((n): n is string => isMasked(model, table, own, n)));
}

/** The masked columns a dataset descriptor over `table` filters, groups, sorts or aggregates on. */
function descriptorHits(model: unknown, table: Obj, own: PersonalKinds, descriptor: Obj): string[] {
    const hits: string[] = [];
    const add = (name: unknown): void => { if (typeof name === 'string' && isMasked(model, table, own, name)) hits.push(name); };
    for (const f of filterFields(descriptor.filters, [])) add(f);
    for (const g of listOf(descriptor.groupBy)) add(g.relatedField !== undefined && g.relatedField !== null ? `${String(g.field)}.${String(g.relatedField)}` : g.field);
    for (const a of listOf(descriptor.aggregates)) if (!COUNTS.has(String(a.fn ?? ''))) add(a.field);
    for (const f of sortFields(descriptor.sort, descriptor.orderBy)) add(f);
    return hits;
}

/** A saved dataset's descriptor over `table` (app_query_data, app_upsert_dataset): a read on a masked column, or null. */
export async function descriptorReadRefusal(draft: Draft, model: unknown, table: Obj | null, descriptor: unknown, deps?: Pick<PayloadDeps, 'optedIn'>): Promise<MaskedRefusal | null> {
    if (!isObject(descriptor)) return null;
    if (descriptor.kind === 'measures') return measureQueryRefusal(model, descriptor);
    if (!table) return null;
    return refusalOf(descriptorHits(model, table, await maskedFieldsOf(draft, model, table, deps), descriptor));
}

/** Whether a path walked from a measure's table ends on a personal field. */
function pathMasked(model: unknown, fact: Obj, path: unknown): boolean {
    if (typeof path !== 'string' || !path) return false;
    const walked = walkPath(model as MeasureModel, fact as MeasureTable, path, ANY_HOPS);
    return !!walked && !('error' in walked) && Object.hasOwn(personalFieldsOf(model, walked.table), String(walked.field.key));
}

const measuresOf = (model: unknown): Obj[] => (isObject(model) ? listOf(model.measures) : []);

/** A measure query (app_query_measures, a measure dataset): a filter (or a screen filter) or a `by` group on a masked column, or null. */
export function measureQueryRefusal(model: unknown, args: unknown): MaskedRefusal | null {
    const q = queryOf(args);
    const keys = new Set<unknown>(measureEntryKeys(q.measures));
    const facts = measuresOf(model).filter((m) => keys.has(m.key) || keys.has(m.id)).map((m) => tableOf(model, m.table)).filter((t): t is Obj => t !== null);
    const paths = [
        ...listOf(q.filters).map((f) => f.path ?? f.field),
        // The filters of a report screen (`context`) tell a value as surely as a filter does.
        ...listOf(q.context).map((f) => f.path ?? f.date),
        ...listOf(q.by).map((e) => e.date ?? e.path ?? e.field),
    ].filter((p): p is string => typeof p === 'string');
    return refusalOf(paths.filter((p) => facts.some((fact) => pathMasked(model, fact, p))));
}

/** A measure as app_upsert_measure saves it: a where or an aggregate (but a count) on a masked column, or null. */
export function measureDefinitionRefusal(model: unknown, measure: unknown): MaskedRefusal | null {
    if (!isObject(measure)) return null;
    const fact = tableOf(model, measure.table);
    if (!fact) return null;
    const hits = listOf(measure.where).map((w) => w.path ?? w.field).filter((p): p is string => typeof p === 'string' && pathMasked(model, fact, p));
    const agg = isObject(measure.agg) ? measure.agg : {};
    if (!COUNTS.has(String(agg.fn ?? ''))) {
        const own = personalFieldsOf(model, fact);
        if (typeof agg.field === 'string' && pathMasked(model, fact, agg.field)) hits.push(agg.field);
        for (const k of referencedKeys(agg.expr, fact as never)) if (Object.hasOwn(own, k)) hits.push(k);
    }
    return refusalOf(hits);
}
