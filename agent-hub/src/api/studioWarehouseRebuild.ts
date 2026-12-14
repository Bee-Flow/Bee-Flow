// "Rebuild from … to …" of a model table (server: routes/studioWarehouseRebuild.mts,
// appStudio/warehouse/periodRebuildView.mts): how many rows a period holds now and after, and the job
// that deletes the period's rows and makes them again from the raw rows. The owner's.

import { apiJson } from './typedRequest';

/** A period of a model table: a date field and two days (yyyy-mm-dd), both ends included. */
export interface Period { field: string; from: string; to: string }

/** The rows of a period now and after a rebuild; `rowsAfter` is null when counting them took too long. */
export interface PeriodPreview extends Period { rowsNow: number; rowsAfter: number | null }

export interface RebuildApi {
    preview(appId: string, tableId: string, period: Period): Promise<PeriodPreview>;
    rebuild(appId: string, tableId: string, period: Period): Promise<{ jobId: string }>;
}

export const rebuildApi: RebuildApi = {
    preview: (appId, tableId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/rebuild-preview', { params: { id: appId, tableId }, body }),
    rebuild: (appId, tableId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/rebuild', { params: { id: appId, tableId }, body }),
};
