// What one row of a model table is, and a group of its columns split into a table of their own
// (server: routes/studioWarehouseSplit.mts, appStudio/warehouse/modelSplit.mts). The owner's alone.

import { apiJson } from './typedRequest';

/** What one row of a model table is: "one row per <fields>" (its grain check, which every refresh runs). */
export interface Grain {
    fields: string[];
    /** The words for one row ("an order line"), or null. */
    label: string | null;
    severity: string;
}

/** Which value counts when the rows of one key disagree. */
export type SplitRule = 'newest' | 'first' | 'common';

export interface SplitShape {
    key: string[];
    columns: string[];
    rule: SplitRule;
    /** The column (a date or a number) that says which row is the newest or the first. */
    order?: string;
    /** The text of the Unknown row (rows without a key). */
    unknown?: string;
}

export interface SplitInput extends SplitShape {
    name: string;
    /** The original no longer keeps the moved columns (it keeps the key). */
    dropColumns?: boolean;
    /** The owner saw what dropping the columns breaks and splits anyway. */
    confirm?: boolean;
}

/** A split counted before it is made. */
export interface SplitPreview {
    errors: string[];
    rows: number;
    capped: boolean;
    cap: number;
    newRows: number;
    collapsed: number;
    unknownRows: number;
    disagree: number;
    columns: Array<{ key: string; disagree: number }>;
    /** Up to five keys whose rows disagree; null when a key column is personal (`examplesHidden`). */
    examples: string[][] | null;
    examplesHidden: boolean;
    rule: SplitRule;
}

export interface SplitApi {
    setGrain(appId: string, tableId: string, grain: { fields: string[]; label?: string | null }): Promise<{ tableId: string; grain: Grain | null; repeats: number | null }>;
    preview(appId: string, tableId: string, shape: SplitShape): Promise<SplitPreview>;
    split(appId: string, tableId: string, input: SplitInput): Promise<{ tableId: string; jobId: string; originalJobId: string | null }>;
}

export const splitApi: SplitApi = {
    setGrain: (appId, tableId, grain) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/grain', { params: { id: appId, tableId }, body: grain }),
    preview: (appId, tableId, shape) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/split/preview', { params: { id: appId, tableId }, body: shape }),
    split: (appId, tableId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/split', { params: { id: appId, tableId }, body: input }),
};
