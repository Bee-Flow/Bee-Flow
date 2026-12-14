// The report side of an App Studio app (server: routes/studio/appDataExportView.mts and
// routes/studio/appReportDelivery.mts): the file a visual downloads, and a person's own switch for the
// reports mailed to them. Every call goes through the typed requests of api/typedRequest.ts.

import type { ApiBody } from './typedRequest';
import { apiFetch } from './typedRequest';

export type ExportBody = ApiBody<'POST /api/studio-apps/{id}/data/export-view'>;

/** The file of one visual: the raw answer (a failed one carries the server's sentence in its JSON). */
export function requestExport(appId: string, body: ExportBody): Promise<Response> {
    return apiFetch('POST /api/studio-apps/{id}/data/export-view', { params: { id: appId }, body });
}

/** Whether this person gets the app's reports by mail, whether the app mails any, and whether report delivery is on for the app's organisation. */
export interface ReportDelivery { deliver: boolean; offered: boolean; available?: boolean }

export async function readReportDelivery(appId: string): Promise<ReportDelivery> {
    const res = await apiFetch('GET /api/studio-apps/{id}/data/report-delivery/me', { params: { id: appId } });
    if (!res.ok) throw new Error('no preference');
    return await res.json() as ReportDelivery;
}

export async function saveReportDelivery(appId: string, deliver: boolean): Promise<boolean> {
    const res = await apiFetch('PUT /api/studio-apps/{id}/data/report-delivery/me', { params: { id: appId }, body: { deliver } });
    if (!res.ok) throw new Error('not saved');
    return deliver;
}
