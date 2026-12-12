// The Speed panel of a model table (server: routes/studioWarehouse.mts, appStudio/warehouse/modelSpeed.mts):
// every index a refresh builds on it with its columns and the reason it exists, the slow questions of the
// question log with what was done about them, the proposals and what was left alone. The owner's.
// A change (speedChange.mts): pin or remove an index, apply (pin) or dismiss a proposal. A summary
// proposal applied makes a summary table (summaryCreate.mts) that measures read in place of this table.

import { apiJson } from './typedRequest';

/** Why an index exists (server: appStudio/warehouse/modelIndexes.mts, speedLearn.mts). */
type SpeedReason = 'row_id' | 'list' | 'key' | 'measure_date' | 'link' | 'person' | 'learned';

export interface SpeedColumn { key: string; name: string | null }

/** A question shape: the kind of each condition, never a value. */
export interface QuestionShapeView {
    kind: string;
    filters: Array<{ col: SpeedColumn; op: string }>;
    group: SpeedColumn[];
    sort: SpeedColumn[];
    join: SpeedColumn[];
}

/** What the product (or a person, or the assistant) decided about a question or an index. */
export interface SpeedDecision {
    shape: string;
    decision: 'learned' | 'proposed' | 'left' | 'removed' | 'dismissed' | 'pinned';
    reason: string;
    detail: Record<string, unknown>;
    index: { columns: SpeedColumn[]; where: { col: SpeedColumn; op: string } | null } | null;
    decidedBy: 'product' | 'assistant' | 'person';
    p50Before: number | null;
    p50After: number | null;
    decidedAt: string | null;
    question: QuestionShapeView | null;
    asked: number | null;
    /** A summary table it proposes or made: its splits and its date per period. */
    summary?: { by: SpeedColumn[]; date: { col: SpeedColumn; level: string } | null } | null;
}

export interface SpeedIndex {
    name: string;
    /** Each column with its field's name; null for a column every table has (id, created_at). */
    columns: SpeedColumn[];
    unique: boolean;
    reason: SpeedReason;
    /** The measures that read the column of a measure's index, by name. */
    measures: string[];
    /** Whether the database holds it now; null when that could not be read. */
    built: boolean | null;
    bytes: number | null;
    /** A learned index: the decision behind it. */
    learned?: SpeedDecision;
}

export interface SlowQuestion {
    shape: string;
    question: QuestionShapeView;
    asked: number;
    slow: number;
    stopped: number;
    cached: number;
    p50Ms: number | null;
    p95Ms: number | null;
    lastSeen: string | null;
    decision: SpeedDecision | null;
    /** How often a summary answered it, the name of the last one, and how often a summary was behind. */
    fromSummary?: number;
    answeredBy?: string | null;
    behind?: number;
}

/** A summary table of this table: its rows, its period and splits, and how many questions it answered. */
export interface SpeedSummary {
    tableId: string;
    name: string;
    rows: number | null;
    level: string | null;
    by: SpeedColumn[];
    answered: number;
}

export interface SpeedView {
    tableId: string;
    name: string;
    rows: number | null;
    indexes: SpeedIndex[];
    budget?: { targetMs: number; stopMs: number };
    questions?: { asked: number; cached: number; slow: number };
    slow?: SlowQuestion[];
    proposals?: SpeedDecision[];
    leftAlone?: SpeedDecision[];
    /** Proposals a person turned down: their own list, not part of `leftAlone`. */
    dismissed?: SpeedDecision[];
    summaries?: SpeedSummary[];
    /** Opened on a summary: the table it summarises. */
    summaryOf?: { tableId: string; name: string } | null;
    /** Stored per month, in how many month parts; or plain because its rows fall in more months than `maxParts`; null when stored plain. */
    storage?: { parts: number } | { months: number; maxParts: number } | null;
}

export interface SpeedChange { action: 'pin' | 'remove' | 'dismiss'; index?: string; shape?: string }

export interface SpeedApi {
    speed(appId: string, tableId: string): Promise<SpeedView>;
    change?(appId: string, tableId: string, body: SpeedChange): Promise<{ tableId: string; action: string; index: string | null }>;
}

export const speedApi: SpeedApi = {
    speed: (appId, tableId) => apiJson('GET /api/studio-apps/{id}/warehouse/models/{tableId}/speed', { params: { id: appId, tableId } }),
    change: (appId, tableId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/speed', { params: { id: appId, tableId }, body }),
};
