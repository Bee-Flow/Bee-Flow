/**
 * app_query_data on a saved dataset (builderTools/dataTools.js applyQueryData with a datasetId):
 * a page of the dataset's own aggregation, read as the person the turn runs for and masked as the
 * rows of its table are (warehouse/maskedReadGuard.mts, builderTools/queryDataArgs.js
 * maskedDatasetPage). Filter, sort and the other row options belong to a table read.
 */

import { createRequire } from 'node:module';
import { readerOf, readModelOf } from './builderTurnRights.mts';
import { layerRowsRefusal, modelTableOf } from '../warehouse/aiRowGate.mts';
import { descriptorReadRefusal } from '../warehouse/maskedReadGuard.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Draft = Obj & { appId?: string | null; userId: string; dataModel?: unknown; datasetIds?: unknown[] };
type Refusal = { error: string; _fixHint?: string };
type Page = { rows: Obj[] } & Obj;

/** What parseQueryArgs (builderTools/queryDataArgs.js) answers for a dataset read. */
export type DatasetQueryArgs = {
    datasetId?: string | null;
    limit?: number;
    cursor?: string | null;
    params?: unknown;
    filter?: unknown; sort?: unknown; orderBy?: unknown; match?: unknown; search?: unknown; expand?: unknown; fields?: unknown;
    limitClamped?: boolean; requestedLimit?: number;
};

type DatasetRef = { tableId?: string; tableKey?: string; descriptor?: { tableId?: string; tableKey?: string } };

const queryArgs = () => nodeRequire('./queryDataArgs') as {
    pageDatasetRows(rows: unknown[], cursor: string | null | undefined, limit: number | undefined): Page;
    pageMeta(page: { more?: boolean; nextCursor?: string | null }, parsed: { limit?: number; limitClamped?: boolean; requestedLimit?: number }): Obj;
    maskedDatasetPage(draftWrap: Draft, table: Obj | null, descriptor: unknown, page: Page): Promise<Obj>;
};

/** The refusal for a datasetId the app does not have, with the ones it does. */
export function unknownDataset(draftWrap: Draft, datasetId: unknown): Refusal {
    const known = (draftWrap.datasetIds || [])
        .map((d) => (d && typeof d === 'object' && (d as { id?: unknown }).id) || d)
        .filter(Boolean);
    return { error: `Unknown datasetId ${JSON.stringify(datasetId)}.`, _fixHint: `Known datasets: ${known.join(', ') || '(none)'}.` };
}

/** The model table a saved dataset reads, and its descriptor. */
export function datasetTableOf(model: unknown, ds: unknown): { table: Obj | null; descriptor: DatasetRef['descriptor'] } {
    const ref = ds as DatasetRef;
    const table = modelTableOf(model, ref.tableId || ref.tableKey || ref.descriptor?.tableId || ref.descriptor?.tableKey);
    return { table, descriptor: ref.descriptor };
}

/** A page of the saved dataset `parsed.datasetId`, or why it is not read. */
export async function queryDataset(draftWrap: Draft, app: Obj, model: unknown, parsed: DatasetQueryArgs): Promise<Obj> {
    const { filter, sort, orderBy, match, search, expand, fields } = parsed;
    if (filter || sort || orderBy || match || search || expand || fields) {
        return { error: 'filter and sort apply to raw table rows (tableId); a saved dataset returns its own aggregation.', _fixHint: 'Page through a dataset with cursor, or query its source table with tableId.' };
    }
    const store = nodeRequire('../../stores/studioAppDataStore') as {
        getDataset(id: string, appId: string | null | undefined, ownerId: string): Promise<Obj | null>;
    };
    const ds = parsed.datasetId ? await store.getDataset(parsed.datasetId, draftWrap.appId, draftWrap.userId) : null;
    if (!ds) return unknownDataset(draftWrap, parsed.datasetId);
    const { table, descriptor } = datasetTableOf(model, ds);
    const refused = layerRowsRefusal(table) || await descriptorReadRefusal(draftWrap, model, table, descriptor);
    if (refused) return refused;
    const datasetCache = nodeRequire('../datasetCache') as {
        runDataset(app: Obj, model: unknown, ds: Obj, viewer: { id: string; role: string }, opts: { params?: unknown }): Promise<{ rows?: unknown }>;
    };
    const out = await datasetCache.runDataset(app, readModelOf(draftWrap), ds, { id: readerOf(draftWrap), role: 'owner' }, { params: parsed.params });
    const { pageDatasetRows, pageMeta, maskedDatasetPage } = queryArgs();
    const page = pageDatasetRows(Array.isArray(out.rows) ? out.rows : [], parsed.cursor, parsed.limit);
    return { ...await maskedDatasetPage(draftWrap, table, descriptor ?? null, page), ...pageMeta({}, parsed) };
}
