// Links between model tables (server: routes/studioWarehouse.mts, appStudio/warehouse/modelLinks.mts):
// the check before a link is saved (how many rows find a row on the other side), the save and the removal.
// The owner's, like every model table route.

import { apiJson } from './typedRequest';
import type { ModelTableView } from './studioWarehouseModels';

/** A field of a model table, with where it links to when it is a link (server: modelTables.mts viewOf). */
export type LinkedField = ModelTableView['fields'][number] & { link?: { table: string; on: string } };

/** One step a tidy-up would add to a model table: a derived column with the trimmed, upper-case value. */
export interface TidyStep { tableId: string; column: string; step: Record<string, unknown> }

export interface LinkCheck {
    rows: number;
    matched: number;
    unmatched: number;
    /** Of the unmatched rows, the ones whose column is empty. */
    empty: number;
    targetRows: number;
    /** Values that occur more than once in the field of the other table. */
    duplicateKeys: number;
    /** Every filled value of the column occurs once: a link of one to one. */
    oneToOne: boolean;
    /** When trimming spaces and ignoring case would match more rows: how many, and the steps that would do it. */
    tidy: { matched: number; steps: TidyStep[]; otherSide: boolean } | null;
    /** Up to 10 values without a match, most frequent first; null when a column holds personal data. */
    sample: Array<{ value: string; rows: number }> | null;
    personal: boolean;
}

export interface LinkInput { field: string; toTable: string; toField: string }

export interface LinksApi {
    check(appId: string, tableId: string, input: LinkInput): Promise<LinkCheck>;
    save(appId: string, tableId: string, input: LinkInput): Promise<{ tableId: string; field: string; linked: boolean }>;
    remove(appId: string, tableId: string, field: string): Promise<{ tableId: string; field: string; linked: boolean }>;
}

export const linksApi: LinksApi = {
    check: (appId, tableId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/link-check', { params: { id: appId, tableId }, body }),
    save: (appId, tableId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/link', { params: { id: appId, tableId }, body }),
    remove: (appId, tableId, field) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/link', { params: { id: appId, tableId }, body: { field, remove: true } }),
};
