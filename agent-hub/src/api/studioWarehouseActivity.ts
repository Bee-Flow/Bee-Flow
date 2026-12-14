// The Activity list of an app's Data area (server: routes/studioWarehouse.mts GET …/warehouse/activity,
// appStudio/warehouse/activity.mts): the loads and refreshes newest first, a page at a time, and on the
// first page what waits for the owner. A read; the owner's.

import type { RunProblem } from './studioWarehouse';
import { apiJson } from './typedRequest';

export type ActivityKind = 'load' | 'refresh' | 'held';
type ActivityOutcome = 'done' | 'warned' | 'held' | 'failed' | 'cancelled' | 'queued' | 'running';
/** The short sentence a problem leads with (studio_activity.problem.<headline>). */
type ActivityHeadline = string;

export interface ActivityQuery {
    tableId?: string | null;
    kind?: ActivityKind | null;
    problems?: boolean;
    before?: string | null;
    limit?: number;
}

/** The counts of a run: rows read, new, changed and gone, and values set aside in quarantine. */
interface ActivityCounts { rows: number; inserted: number; updated: number; deleted: number; rejected: number }

/** One load or refresh of the run log, with its table and source by name. */
export interface ActivityItem extends ActivityCounts {
    id: string;
    kind: 'load' | 'refresh';
    outcome: ActivityOutcome;
    /** What it is about, by id and by name. */
    tableId: string; table: string; sourceId: string | null; source: string | null;
    /** When it ended (or started, or was queued), and how long it took. */
    at: string | null; durationMs: number | null;
    /** Its held rows still wait for the owner. */
    waiting: boolean;
    /** What started it: schedule, manual, upstream, published, approved, erase. */
    trigger: string | null;
    headline: ActivityHeadline | null;
    problem: RunProblem | null;
}

/** What waiting rows have in common, as data the screen puts in words (studio_activity.pattern.<kind>). */
export interface ActivityPattern {
    kind: 'not_null' | 'unique' | 'allowed_values' | 'row_count' | 'expression' | 'relationship' | 'quarantine';
    /** Rows it is true of (a row count: the rows of the new table). */
    n: number;
    /** The column, the check's name, the other table of a relationship. */
    field?: string; name?: string; table?: string;
    /** The range of a row count check. */
    min?: number | null; max?: number | null;
    /** Quarantine: why the value could not be stored, as a code and in English. */
    code?: string | null; reason?: string;
}

export interface ActivityExamples {
    columns: Array<{ key: string; name: string }>;
    rows: Array<Record<string, string | number | boolean | null>>;
}

interface HeldDetail {
    counts: { rowsLive: number; rowsNext: number; changed: number; added: number; removed: number } | null;
    patterns: ActivityPattern[];
    examples: ActivityExamples | null;
    examplesHidden: boolean;
    measures: string[];
    screens: string[];
}

interface WaitBase { tableId: string; table: string; since: string | null }
export interface HeldWait extends WaitBase { kind: 'held'; jobId: string; problem: RunProblem | null; detail: HeldDetail | null }
export interface QuarantineWait extends WaitBase { kind: 'quarantine'; sourceId: string | null; total: number; patterns: ActivityPattern[]; examples: ActivityExamples | null; examplesHidden: boolean }
export interface FailedWait extends WaitBase { kind: 'failed'; jobId: string; runKind: 'load' | 'refresh'; sourceId: string | null; source: string | null; problem: RunProblem | null; headline: ActivityHeadline }
export type WaitingItem = HeldWait | QuarantineWait | FailedWait;

export interface ActivityPage {
    /** What waits for the owner; only on the first page (null after). */
    waiting: WaitingItem[] | null;
    items: ActivityItem[];
    /** The cursor of the next page, or null on the last. */
    next: string | null;
    lastRunAt: string | null;
}

export interface ActivityApi {
    activity(appId: string, query: ActivityQuery): Promise<ActivityPage>;
}

export const activityApi: ActivityApi = {
    activity: (appId, q) => apiJson<'GET /api/studio-apps/{id}/warehouse/activity', ActivityPage>('GET /api/studio-apps/{id}/warehouse/activity', {
        params: { id: appId },
        query: {
            tableId: q.tableId ?? undefined,
            kind: q.kind ?? undefined,
            problems: q.problems ? true : undefined,
            before: q.before ?? undefined,
            limit: q.limit,
        },
    }),
};
