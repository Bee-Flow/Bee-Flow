/**
 * A saved dataset that is a measure query. The builder offers it as its own tool, so the pinned
 * schema of app_upsert_dataset keeps its bytes:
 *
 *   app_upsert_measure_dataset { name, datasetId?, query: { measures, by?, filters?, params?, sort?, limit? } }
 *
 * and app_upsert_dataset takes the same as its descriptor ({ kind: 'measures', ... }), for a
 * caller that sends it there:
 *
 *   { name, datasetId?, descriptor: { kind: 'measures', measures, by?, filters?, params?, sort?, limit? } }
 *
 * Saved only when the query compiles (appStudio/measureDataset.mts); the dataset rests on the fact
 * table of its measures (its tableId), and the answer previews the numbers as the owner reads
 * them, framed as app data like every dataset preview. A binding's params are the values of a
 * calculation's parameters, by name.
 */

import { createRequire } from 'node:module';
import { readerOf } from './builderTurnRights.mts';
import { measureQueryRefusal } from '../warehouse/maskedReadGuard.mts';
import { measureDescriptorErrors, measureDatasetQuery, descriptorParams } from '../measureDataset.mts';
import { runMeasureRead, type MeasureAnswer, type MeasureReadCtx } from '../measureRead.mts';
import { measuresOf, isCalc, baseMeasuresOf } from '../../core/dataEngine/measures/measureCalc.mts';
import { tableIdentity } from '../../core/dataEngine/measures/measurePaths.mts';
import type { MeasureQuery } from '../../core/dataEngine/measures/measureCompiler.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Draft = Obj & { appId?: string | null; userId: string; orgId?: string | null; dataModel?: unknown; datasetIds?: unknown[] };
type Row = Obj & { id: string; name?: string };

export type MeasureDatasetDeps = {
    create(appId: string, ownerId: string, fields: Obj): Promise<Row>;
    update(id: string, appId: string, ownerId: string, fields: Obj): Promise<Row | null>;
    read(ctx: MeasureReadCtx, query: MeasureQuery): Promise<MeasureAnswer>;
};

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const PREVIEW_ROWS = 10;

function defaultDeps(): MeasureDatasetDeps {
    const store = nodeRequire('../../stores/studioAppDataStore') as {
        createDataset(appId: string, ownerId: string, fields: Obj): Promise<Row>;
        updateDataset(id: string, appId: string, ownerId: string, fields: Obj): Promise<Row | null>;
    };
    return {
        create: (...a) => store.createDataset(...a),
        update: (...a) => store.updateDataset(...a),
        read: (ctx, query) => runMeasureRead(ctx, query, { refresh: true }),
    };
}

/** The table the query's base measures read (one: the compiler refused more). */
function factTableId(model: unknown, measures: unknown): string | null {
    const all = measuresOf(model);
    const keys = Array.isArray(measures) ? measures.filter((k): k is string => typeof k === 'string') : [];
    for (const key of keys) {
        const m = all.find((x) => x.key === key);
        const base = m && isCalc(m) ? all.find((x) => baseMeasuresOf(key, all).has(String(x.key))) : m;
        const id = base ? tableIdentity(model as never, base.table) : null;
        if (id) return id;
    }
    return null;
}

/** Create the dataset or update the one named; an error object when that cannot be. */
async function saveRow(draftWrap: Draft & { appId: string }, args: Obj, fields: Obj, deps: MeasureDatasetDeps): Promise<Row | Obj> {
    const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : null;
    const ttl = Number.isFinite(args.cacheTtlSeconds) ? { cacheTtlSeconds: args.cacheTtlSeconds } : {};
    if (typeof args.datasetId === 'string' && args.datasetId) {
        const row = await deps.update(args.datasetId, draftWrap.appId, draftWrap.userId, { ...(name ? { name } : {}), ...fields, ...ttl });
        return row || { error: `Unknown datasetId ${JSON.stringify(args.datasetId)}.`, _fixHint: 'Omit datasetId to create a new dataset.' };
    }
    if (!name) return { error: 'name is required when creating a dataset.' };
    return deps.create(draftWrap.appId, draftWrap.userId, { name, ...fields, ...ttl });
}

/** Put the dataset's entry in the draft's list, replacing the one with its id. */
function rememberEntry(draftWrap: Draft, row: Row, params: string[], descriptor: Obj): void {
    // The query rides along as the saved row's does (datasetParams.datasetEntry): the data block names its measures.
    const { kind: _kind, ...measureRead } = descriptor;
    const entry = { id: row.id, name: row.name, ...(params.length ? { params } : {}), measureRead };
    const list = Array.isArray(draftWrap.datasetIds) ? [...draftWrap.datasetIds] : [];
    const at = list.findIndex((d) => ((isObject(d) ? d.id : d) === row.id));
    if (at >= 0) list[at] = entry; else list.push(entry);
    draftWrap.datasetIds = list;
}

export async function applyUpsertMeasureDataset(draftWrap: Draft, args: Obj, deps: MeasureDatasetDeps = defaultDeps()): Promise<Obj> {
    const descriptor = args.descriptor as Obj;
    const model = isObject(draftWrap.dataModel) ? draftWrap.dataModel : { tables: [] };
    const errors = measureDescriptorErrors(model, descriptor);
    if (errors.length) {
        return {
            error: `The measure query does not read: ${errors.join('; ')}`,
            _fixHint: 'A measure dataset is { kind: "measures", measures: [keys], by?, filters?, params?, sort?, limit? }; try the query with app_query_measures first.',
        };
    }
    const masked = measureQueryRefusal(model, descriptor);
    if (masked) return masked;
    const appId = draftWrap.appId;
    if (!appId) return { error: 'The app is not saved yet: add a table and a measure first.' };
    const tableId = factTableId(model, descriptor.measures);
    const saved = await saveRow({ ...draftWrap, appId }, args, { tableId, descriptor }, deps);
    if (typeof saved.id !== 'string') return saved;
    const row = saved as Row;
    const params = Object.keys(descriptorParams(descriptor));
    rememberEntry(draftWrap, row, params, descriptor);
    const ctx: MeasureReadCtx = { model, role: 'owner', viewer: { id: readerOf(draftWrap) }, app: { id: appId, userId: draftWrap.userId }, ownerScope: draftWrap.userId, orgId: draftWrap.orgId ?? null };
    const out = await deps.read(ctx, measureDatasetQuery(descriptor));
    return {
        datasetId: row.id, name: row.name, tableId, kind: 'measures',
        ...(params.length ? { params } : {}),
        preview: out.rows.slice(0, PREVIEW_ROWS), rowCount: out.rows.length,
        ...(out.truncated ? { truncated: true } : {}),
    };
}

/**
 * app_upsert_measure_dataset { name, datasetId?, query, cacheTtlSeconds? }: the query is saved as the
 * descriptor { kind: 'measures', ...query }, through the same path as above.
 */
export async function applySaveMeasureDataset(draftWrap: Draft, args: unknown, deps: MeasureDatasetDeps = defaultDeps()): Promise<Obj> {
    const a = isObject(args) ? args : {};
    if (!isObject(a.query)) {
        return { error: 'query is required: the measure query to save.', _fixHint: 'Send query: { measures: ["<key>"], by?, filters?, params?, sort?, limit? }, as app_query_measures takes it.' };
    }
    const { kind: _kind, ...query } = a.query;
    const { query: _query, ...rest } = a;
    return applyUpsertMeasureDataset(draftWrap, { ...rest, descriptor: { kind: 'measures', ...query } }, deps);
}
