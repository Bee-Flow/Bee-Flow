// Access and privacy of an App Studio app (server: routes/studioWarehousePrivacy.mts,
// appStudio/warehouse/privacy/): the app's tables against its roles, what a role or a member reads
// (counts, never rows), the register of personal columns with the scan and a decision per column,
// and an erasure request for one person. The owner's alone.

import { apiJson } from './typedRequest';

type TableKind = 'app' | 'model' | 'raw';

/** What a role reads of a table: every row, the rows it added, or none; narrowed by a row rule. */
export interface GridCell {
    reads: 'all' | 'own' | 'none';
    rule: boolean;
    ruleText: string | null;
    hidden: string[];
}

export interface GridRow { tableId: string; name: string; kind: TableKind; cells: Record<string, GridCell> }
export interface AccessGrid { roles: Array<{ key: string; name: string }>; tables: GridRow[] }

/** Why a column is personal: a person marked it, its name says so, or it is made from one that is. */
type Origin = 'marked' | 'name' | 'inherited';
type Retention = 'with_source' | 'until_refresh' | 'unknown';

export interface RegisterColumn {
    tableId: string; table: string; tableKind: TableKind; column: string; name: string;
    kind: string; origin: Origin;
    from: Array<{ table: string; column: string }>;
    seenBy: string[];
    travelsTo: string[];
    retention: Retention;
}

export interface RegisterTable { tableId: string; name: string; kind: TableKind; sourceId: string | null; notPersonal: string[]; decidable: boolean }

export interface PrivacyOverview { grid: AccessGrid; columns: RegisterColumn[]; tables: RegisterTable[] }

export interface ViewAsTable {
    tableId: string; name: string; kind: TableKind;
    readable: boolean;
    rows: number | null; total: number | null;
    hidden: string[];
    personal: boolean;
    note: 'linked' | 'count_failed' | null;
}

export interface ViewAsAnswer { role: string | null; member: boolean; tables: ViewAsTable[] }

export interface ScanAnswer {
    tableId: string; sampled: number;
    proposals: Array<{ column: string; name: string; kind: string; confidence: string }>;
    unchecked: string[];
    /** The same columns as the screen names them. */
    uncheckedNames: string[];
}

export type Decision = 'personal' | 'not_personal';

/** What the app does not reach from here, by kind. */
export interface ErasureOutside {
    appTables: Array<{ tableId: string; name: string }>;
    sources: Array<{ sourceId: string; name: string }>;
    unsearchable: Array<{ tableId: string; name: string }>;
}

/** `lost`: an emptied picture in time, whose past periods a refresh does not bring back. */
export interface ModelErasePreview { tableId: string; name: string; rows: number; emptied: boolean; lost: boolean }

export interface ErasurePreview {
    /** `columns`: the names of the columns the person was looked for in. */
    tables: Array<{ tableId: string; name: string; rows: number; columns: string[]; models: ModelErasePreview[] }>;
    rows: number;
    outside: ErasureOutside;
}

export interface ErasureReceipt {
    receiptId: string; at: string;
    tables: Array<{ tableId: string; name: string; rows: number; rejects: number; columns: string[] }>;
    /** `refilled` false: an emptied picture in time, whose past periods are lost. */
    models: Array<{ tableId: string; name: string; refilled: boolean }>;
    rows: number; rejects: number;
    outside: ErasureOutside;
}

export interface PrivacyApi {
    overview(appId: string): Promise<PrivacyOverview>;
    viewAs(appId: string, who: { role: string } | { userId: string }): Promise<ViewAsAnswer>;
    scan(appId: string, tableId: string): Promise<ScanAnswer>;
    decide(appId: string, input: { tableId: string; column: string; decision: Decision }): Promise<unknown>;
    previewErasure(appId: string, subject: string): Promise<ErasurePreview>;
    erase(appId: string, subject: string): Promise<ErasureReceipt>;
}

export const privacyApi: PrivacyApi = {
    overview: (appId) => apiJson<'GET /api/studio-apps/{id}/warehouse/privacy', PrivacyOverview>('GET /api/studio-apps/{id}/warehouse/privacy', { params: { id: appId } }),
    viewAs: (appId, who) => apiJson<'POST /api/studio-apps/{id}/warehouse/privacy/view-as', ViewAsAnswer>('POST /api/studio-apps/{id}/warehouse/privacy/view-as', { params: { id: appId }, body: who }),
    scan: (appId, tableId) => apiJson<'POST /api/studio-apps/{id}/warehouse/privacy/scan', ScanAnswer>('POST /api/studio-apps/{id}/warehouse/privacy/scan', { params: { id: appId }, body: { tableId } }),
    decide: (appId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/privacy/marks', { params: { id: appId }, body: input }),
    previewErasure: (appId, subject) => apiJson<'POST /api/studio-apps/{id}/warehouse/privacy/erasure/preview', ErasurePreview>('POST /api/studio-apps/{id}/warehouse/privacy/erasure/preview', { params: { id: appId }, body: { subject } }),
    erase: (appId, subject) => apiJson<'POST /api/studio-apps/{id}/warehouse/privacy/erasure', ErasureReceipt>('POST /api/studio-apps/{id}/warehouse/privacy/erasure', { params: { id: appId }, body: { subject, confirmed: true } }),
};
