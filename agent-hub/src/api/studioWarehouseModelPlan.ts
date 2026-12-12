// "Make this a model" and one table of things from several sources (server: routes/studioWarehouseSplit.mts,
// appStudio/warehouse/modelPlan.mts and modelKeyMap.mts). The owner's alone.

import { apiJson } from './typedRequest';
import type { ApiBody } from './typedRequest';

/** What a count over a table's rows says about itself: refusals, its rows, and whether it stopped at the cap. */
interface Counted { errors: string[]; rows: number; capped: boolean; cap: number }

/** A thing found in a flat table: what the request takes for it, and the counts of its split. `values`: its keys (rows without the Unknown row). */
export type PlanThing = Omit<PlanThingInput, 'unknown'> & {
    unknown: string;
    values: number; newRows: number; collapsed: number; unknownRows: number; disagree: number;
    disagreeColumns: Array<{ key: string; disagree: number }>;
};

/** The plan of "Make this a model": counts and column names, never a value of a row. */
export type ModelPlan = Counted & {
    grain: { fields: string[] } | null;
    things: PlanThing[];
    /** Columns that are no thing: a handful of values and no columns of their own, or a column that goes with a thing (`within`). */
    notThings: Array<{ column: string; values: number; within: string | null }>;
    /** The columns that stay with the events. */
    facts: string[];
    date: { field: string; days: number; calendar: boolean } | null;
};

/** The request of "Make this a model", as the route's schema declares it. */
export type MakeModelInput = ApiBody<'POST /api/studio-apps/{id}/warehouse/models/{tableId}/make-model'>;
type PlanThingInput = MakeModelInput['things'][number];

interface MadeModel {
    tableId: string;
    things: Array<{ tableId: string; key: string; name: string; jobId: string }>;
    originalJobId: string | null;
}

/** One table of things from several sources, as the route's schema declares it. */
export type KeyMapInput = ApiBody<'POST /api/studio-apps/{id}/warehouse/key-map'>;
/** One source of a key map: its table, the column that identifies the thing there, and which of its columns fills each column of the thing. */
type KeyMapSource = KeyMapInput['sources'][number];

/** The numbers of a key map before it is made: things, things in more than one source, rows without a key, and per source the things only it has. */
export type KeyMapPreview = Counted & { things: number; inSeveral: number; unknownRows: number; sources: Array<{ label: string; rows: number; only: number }> };

export interface ModelPlanApi {
    shape(appId: string, tableId: string): Promise<ModelPlan>;
    makeModel(appId: string, tableId: string, input: MakeModelInput): Promise<MadeModel>;
    keyMapPreview(appId: string, input: KeyMapInput): Promise<KeyMapPreview>;
    keyMap(appId: string, input: KeyMapInput): Promise<{ tableId: string; jobId: string }>;
}

export const modelPlanApi: ModelPlanApi = {
    shape: (appId, tableId) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/shape', { params: { id: appId, tableId }, body: {} }),
    makeModel: (appId, tableId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/make-model', { params: { id: appId, tableId }, body: input }),
    keyMapPreview: (appId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/key-map/preview', { params: { id: appId }, body: input }),
    keyMap: (appId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/key-map', { params: { id: appId }, body: input }),
};
