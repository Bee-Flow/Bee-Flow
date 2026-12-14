// History, pictures in time and tables in between of model tables (server: routes/studioWarehouseTime.mts,
// appStudio/warehouse/modelTime.mts). Every call is checked: a refused request throws with the server's sentence.

import { apiJson } from './typedRequest';

export type PictureEvery = 'day' | 'week' | 'month';

export interface TimeApi {
    /** Keep history of these columns of a table of things (none: stop); a refresh is queued when it is on. */
    setHistory(appId: string, tableId: string, input: { columns: string[]; changedOn?: string | null }): Promise<{ tableId: string; jobId: string | null }>;
    /** A new model table that keeps a picture of this one every day, week or month. */
    makePicture(appId: string, tableId: string, input: { every: PictureEvery; name?: string }): Promise<{ tableId: string; jobId: string }>;
    /** This table is a table in between: one row per pair (a customer in a segment). */
    setBridge(appId: string, tableId: string, bridge: boolean): Promise<{ tableId: string }>;
}

export const timeApi: TimeApi = {
    setHistory: (appId, tableId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/history', { params: { id: appId, tableId }, body: input }),
    makePicture: (appId, tableId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/picture', { params: { id: appId, tableId }, body: input }),
    setBridge: (appId, tableId, bridge) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/bridge', { params: { id: appId, tableId }, body: { bridge } }),
};
