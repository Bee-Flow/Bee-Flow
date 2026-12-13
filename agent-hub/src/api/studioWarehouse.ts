// The warehouse of an app (server: routes/studioWarehouse.mts): its sources with their state and
// runs, its raw tables, the organisation's declaration, and the source wizard's reads. Every call is
// checked: a refused request throws a RefusedError with the server's sentence.

import { API_BASE, mutate } from './mutate';
import { apiJson, type ApiBody } from './typedRequest';

type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** One run of the run log: what it read and wrote, how long it took, how it ended. */
export interface DataRun {
    jobId: string;
    kind: string;
    lane: string;
    tableId: string;
    sourceId: string | null;
    status: RunStatus | string;
    trigger: string | null;
    attempt: number;
    rowsIn: number;
    inserted: number;
    updated: number;
    deleted: number;
    rejected: number;
    truncated: boolean;
    errorCode: string | null;
    error: string | null;
    queuedAt: string | null;
    startedAt: string | null;
    endedAt: string | null;
    durationMs: number | null;
    lagSeconds: number | null;
    /** What went wrong, as a sentence (server: appStudio/warehouse/runProblem.mts); null when nothing did. */
    problem?: RunProblem | null;
    /** How a refresh of a model table ran and why (server: appStudio/warehouse/refreshParts.mts); null for a load. */
    refreshMode?: RefreshMode | null;
}

/**
 * How a refresh ran: in parts over the rows that changed, whole (with the reason), or one period
 * rebuilt. `text` is the server's English; the screen says it by `mode` and `reason`.
 */
export interface RefreshMode {
    mode: 'parts' | 'whole' | 'period' | string;
    reason: string;
    n?: number;
    table?: string;
    from?: string;
    to?: string;
    text: string;
    /** The month parts of the table after the refresh, when it is stored per month. */
    parts?: number;
}

/** A reason rows of a test load would be refused: `code` is translated (studio_warehouse.reject.<code>), `reason` is its English. */
export interface TrialReject {
    field: string;
    reason: string;
    code?: string | null;
    count: number;
}

/** What went wrong in a load or a refused read: a studio_warehouse key, its values, and its English. */
export interface RunProblem {
    reason: string;
    key: string;
    values: Record<string, string | number>;
    text: string;
}

/** One part of the app that reads a source's raw table, by the names the person gave it. */
export interface UsedByItem {
    kind: 'field' | 'measure' | 'screen';
    name: string;
    /** The table a relation field is on. */
    table?: string;
}

export interface SourceView {
    groupSchedule?: { minutes: number; table: string };
    id: string;
    name: string;
    kind: string;
    target: string;
    strategy: string;
    everyMinutes: number | null;
    confirmed: boolean;
    confirmedAt: string | null;
    paused: boolean;
    pausedReason: string | null;
    block: 'unconfirmed' | 'paused' | null;
    lastRun: DataRun | null;
    /** What reads its raw table besides the source: a relation field, a measure, a screen of the draft. */
    usedBy?: UsedByItem[];
    /** Where it reads and with which saved connection: what a confirmation is for. */
    origin?: SourceOrigin;
    /** Its raw table was part of the published app: removing it asks a reason. */
    wasLive?: boolean;
    /** How the source writes the dates and numbers of a column, by column key. */
    formats?: Record<string, ValueFormat>;
    /** How far behind its source the table is now, and the owner's goal for it (`none`: no goal). */
    freshness?: Freshness;
    /** A push source: the address of its inbox once it was made (never the secret). */
    inboxPath?: string | null;
}

/** The lag of a raw table in seconds (null: not known yet) and the goal in minutes. */
export interface Freshness {
    lagSeconds: number | null;
    targetMinutes: number | null;
    state: 'none' | 'unknown' | 'fresh' | 'late';
}

/** A saved database connection of the owner: never a secret. */
interface DatabaseConnection {
    id: string;
    label: string;
    engine: 'postgres' | 'firebird';
    server: string | null;
    database: string | null;
}

/** Only the transient sign-in form carries these values. The saved response contains public metadata. */
export type NewDatabaseConnection = ApiBody<'POST /api/studio-apps/{id}/warehouse/databases/connections'>;
export interface DatabaseCheck { relations: number; limited: boolean }

/** A table or view of a database, and a column of one. */
export interface DatabaseRelation { schema: string | null; name: string; view: boolean }
interface DatabaseColumn { name: string; type: string }

type DateOrder = 'dmy' | 'mdy' | 'ymd';
type DecimalSign = ',' | '.';
/** How a column writes its dates (day, month, year order) and numbers (decimal sign). */
export interface ValueFormat { date?: DateOrder; decimal?: DecimalSign }

export interface SourceOrigin {
    host: string | null;
    connection: string | null;
    integration: string | null;
    tool: string | null;
    file: string | null;
    /** A database source: the table or view it reads. */
    database?: string | null;
}

interface DeclarationView {
    text: string;
    version: number;
    tier: string;
    required: boolean;
    accepted: boolean;
    acceptedAt: string | null;
}

export interface WarehouseView {
    orgId: string | null;
    available: { ok: boolean; code: string | null; message: string | null };
    declaration: DeclarationView;
    engine: { ok: boolean; message: string | null };
    /** The least seconds between two scheduled loads of a source (what the operator allows). */
    minPollSeconds?: number;
    sources: SourceView[];
    tables: Array<{ id: string; key: string; name: string; rows: number | null; subjectFields: string[]; fields?: Array<{ key: string; name?: string; type: string }>; personalByName?: Record<string, string> }>;
}

/** A column of a source's first page: how full it is, and whether it could be the key or the cursor. */
export interface InspectColumn {
    key: string;
    type: string;
    filled: number;
    distinct: number;
    keyCandidate: boolean;
    cursorCandidate: boolean;
    personal?: string;
    /** How its values write a date or a number when that is not the plain way. */
    format?: ValueFormat;
    /** The values fit more than one format (day or month first): the owner chooses. */
    formatAmbiguous?: boolean;
}

/** A person column as the AI and the wizard see it: its kind and counts, never a value. */
export interface PersonalProfile {
    key: string;
    kind: string;
    rows: number;
    filled: number;
    distinct: number;
}

export type Row = Record<string, unknown>;

export interface Inspection {
    sourceId: string;
    read: number;
    more: boolean;
    columns: InspectColumn[];
    keyCandidates: string[][];
    cursorCandidates: string[];
    classification: Array<{ key: string; kind: string; by: string; confidence: string }>;
    rows: Row[];
    personalColumns?: PersonalProfile[];
    /** The text and JSON columns the privacy guard could not read: they count as personal. */
    scanUnavailable?: { columns: string[]; note: string };
    /** Columns named like a column the table keeps for itself, read under another key. */
    renamed?: Array<{ from: string; to: string }>;
}

/** An integration the person has connected, with its actions that list rows. */
export interface IntegrationChoice {
    id: string;
    label: string;
    tools: Array<{ name: string; label: string; rowsPath: string | null }>;
}

/** What the owner changes by hand in the source panel; a key left out stays as it was. */
export interface SourceSettings {
    name?: string;
    everyMinutes?: number | null;
    /** How many minutes behind its source the table may be; null: no goal. */
    freshnessMinutes?: number | null;
    fields?: Array<{ key: string; type: string }>;
    formats?: Record<string, ValueFormat>;
    subjectFields?: string[];
}

/** A saved source; `retyped`: the columns whose type changed in the table, with how many values could not be read as the new type and were emptied. */
export interface SettingsSaved {
    saved: true;
    retyped?: Array<{ field: string; from: string; to: string; rows: number | null; cleared: number }>;
}

export interface TrialResult {
    mode: 'trial';
    sourceId: string;
    trial: { read: number; more: boolean; rows: number; rejected: number; rejects: TrialReject[]; missingKey: string[] };
    rows: Row[];
    personalColumns?: PersonalProfile[];
}

export type FileUpdateInput = ApiBody<'POST /api/studio-apps/{id}/warehouse/sources/{sourceId}/file'>;
export interface FileReview {
    saved: boolean; version: number; compatible: boolean; read: number; more: boolean;
    accepted: number; rejected: number; duplicates: number; extra: number; missing: string[];
    keys: string[]; reconciles: boolean;
}

export interface WarehouseApi {
    updateFile(appId: string, sourceId: string, input: FileUpdateInput): Promise<FileReview>;
    overview(appId: string): Promise<WarehouseView>;
    runs(appId: string, sourceId: string | null): Promise<DataRun[]>;
    runNow(appId: string, sourceId: string): Promise<{ jobId: string; existing: boolean }>;
    confirm(appId: string, sourceIds?: string[]): Promise<{ confirmed: string[] }>;
    pause(appId: string, sourceId: string, paused: boolean): Promise<{ paused: boolean; cancelled: number }>;
    acceptDeclaration(orgId: string): Promise<DeclarationView & { available: boolean }>;
    connections(appId: string): Promise<{ connections: Array<{ provider: string; status: string }>; note: string }>;
    /** The connected integrations and their actions that list rows, by name. */
    integrations(appId: string): Promise<{ integrations: IntegrationChoice[] }>;
    /** Change a saved source by hand: name, schedule, column types and formats, personal columns. */
    settings(appId: string, sourceId: string, settings: SourceSettings): Promise<SettingsSaved>;
    inspect(appId: string, sourceId: string): Promise<Inspection>;
    trial(appId: string, sourceId: string): Promise<TrialResult>;
    aiValues(appId: string): Promise<{ objectIds: string[] }>;
    setAiValues(appId: string, objectId: string, enabled: boolean): Promise<{ objectId: string; enabled: boolean }>;
    /** The wizard on a source not saved yet, with app_upsert_source's arguments. */
    plan<S extends PlanStep>(appId: string, step: S, source: SourceArgs): Promise<PlanAnswer[S]>;
    /** A file source's file: stored as an attachment of the app; its id goes into the source. */
    uploadFile(appId: string, file: File): Promise<{ id: string }>;
    /**
     * The source and its raw table go (409 source_in_use while something reads the table). A table
     * that was part of the published app needs the owner's reason (422 reason_required without one).
     */
    remove(appId: string, sourceId: string, reason?: string): Promise<{ removed: true; sourceId: string; tableId: string | null; cancelledRuns: number }>;
    /** The owner's saved database connections (never a secret). */
    databaseConnections(appId: string): Promise<{ connections: DatabaseConnection[] }>;
    /** Connect a PostgreSQL database: its password is sealed in the owner's vault. */
    testDatabaseConnection(appId: string, connection: NewDatabaseConnection): Promise<DatabaseCheck>;
    saveDatabaseConnection(appId: string, connection: NewDatabaseConnection): Promise<DatabaseConnection>;
    /** The tables and views a connection can read, or (with a relation) the columns of one. */
    browseDatabase(appId: string, input: { engine: 'postgres' | 'firebird'; connection?: string; schema?: string; relation?: string }): Promise<{ relations?: DatabaseRelation[]; columns?: DatabaseColumn[] }>;
    /** The address of a push source's inbox with a new secret, shown this once. */
    makeInbox(appId: string, sourceId: string): Promise<{ path: string; secret: string }>;
    /** Erase a person's rows from a raw table by the value of its subject fields. */
    erase(appId: string, tableId: string, subject: string): Promise<{ keys: number; rows: number }>;
}

/** What each step of the wizard's plan route answers. */
export interface PlanAnswer {
    inspect: Omit<Inspection, 'sourceId'>;
    trial: Omit<TrialResult, 'sourceId'>;
    save: { saved: true; created: boolean; source: { id: string; name: string }; table: { id: string; key: string } };
}
export type PlanStep = keyof PlanAnswer;

/** What app_upsert_source takes: the wizard and the builder's tool plan a source the same way. */
export interface SourceArgs {
    name?: string;
    kind: string;
    connection: Record<string, unknown>;
    table?: { key: string; name?: string; fields: Array<{ key: string; type: string }>; subjectFields?: string[] };
    load?: SourceLoad;
}

/** A source's load block as app_upsert_source takes it (server: dataModel/warehouseValidate.mts). */
export interface SourceLoad {
    strategy: string;
    key: string[];
    cursor?: { field: string; kind: 'timestamp' | 'number' | 'text' };
    paging?: { kind: 'offset' | 'page' | 'cursor' | 'link'; param: string; path?: string; pageSize?: number; limitParam?: string };
    deletes?: 'none' | 'reconcile';
    schedule?: { everyMinutes: number };
    /** A push source: the column that says which copy of a row is newer. */
    version?: { field: string; kind: 'number' | 'timestamp' | 'text' };
    /** How many minutes behind its source the table may be. */
    freshness?: { targetMinutes: number };
    formats?: Record<string, ValueFormat>;
}

// The wizard's routes are not in apiTypes.generated.ts until its next generation: their paths are built here.
const appPath = (appId: string, tail: string) => `${API_BASE}/api/studio-apps/${encodeURIComponent(appId)}/warehouse${tail}`;
const postJson = async <T>(url: string, body: unknown): Promise<T> =>
    (await mutate(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<T>;
const getJson = async <T>(url: string): Promise<T> => (await mutate(url)).json() as Promise<T>;
/** The address a pushed source is sent rows at, as a full web address (the server's own origin when the path is relative). */
export const inboxUrl = (path: string): string => new URL(`${API_BASE}${path}`, window.location.origin).href;
const sourceParams = (appId: string, sourceId: string) => ({ id: appId, sourceId });

export const warehouseApi: WarehouseApi = {
    updateFile: (appId, sourceId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/sources/{sourceId}/file', { params: sourceParams(appId, sourceId), body }),
    overview: (appId) => apiJson('GET /api/studio-apps/{id}/warehouse', { params: { id: appId } }),
    runs: async (appId, sourceId) => (await apiJson<'GET /api/studio-apps/{id}/warehouse/runs', { runs: DataRun[] }>(
        'GET /api/studio-apps/{id}/warehouse/runs', { params: { id: appId }, query: { sourceId: sourceId ?? undefined, limit: 50 } },
    )).runs,
    runNow: (appId, sourceId) => apiJson('POST /api/studio-apps/{id}/warehouse/sources/{sourceId}/run', { params: sourceParams(appId, sourceId), body: {} }),
    confirm: (appId, sourceIds) => apiJson('POST /api/studio-apps/{id}/warehouse/sources/confirm', { params: { id: appId }, body: sourceIds ? { sourceIds } : {} }),
    pause: (appId, sourceId, paused) => apiJson('POST /api/studio-apps/{id}/warehouse/sources/{sourceId}/pause', { params: sourceParams(appId, sourceId), body: { paused } }),
    acceptDeclaration: (orgId) => apiJson('POST /api/studio-warehouse/orgs/{orgId}/declaration', { params: { orgId }, body: {} }),
    connections: (appId) => getJson(appPath(appId, '/connections')),
    integrations: (appId) => getJson(appPath(appId, '/integrations')),
    settings: (appId, sourceId, settings) => postJson(appPath(appId, `/sources/${encodeURIComponent(sourceId)}/settings`), settings),
    inspect: (appId, sourceId) => postJson(appPath(appId, `/sources/${encodeURIComponent(sourceId)}/inspect`), {}),
    trial: (appId, sourceId) => postJson(appPath(appId, `/sources/${encodeURIComponent(sourceId)}/trial`), {}),
    aiValues: (appId) => getJson(appPath(appId, '/ai-values')),
    setAiValues: (appId, objectId, enabled) => postJson(appPath(appId, '/ai-values'), { objectId, enabled }),
    plan: (appId, step, source) => postJson(appPath(appId, '/sources/plan'), { step, source }),
    uploadFile: async (appId, file) => {
        const form = new FormData();
        form.append('file', file);
        const res = await apiJson<'POST /api/studio-apps/{id}/data/attachments', { attachment: { id: string } }>(
            'POST /api/studio-apps/{id}/data/attachments', { params: { id: appId }, init: { body: form } },
        );
        return { id: res.attachment.id };
    },
    databaseConnections: (appId) => apiJson('GET /api/studio-apps/{id}/warehouse/databases/connections', { params: { id: appId } }),
    testDatabaseConnection: (appId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/databases/test', { params: { id: appId }, body }),
    saveDatabaseConnection: (appId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/databases/connections', { params: { id: appId }, body }),
    browseDatabase: (appId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/databases/browse', { params: { id: appId }, body }),
    makeInbox: (appId, sourceId) => postJson(appPath(appId, `/sources/${encodeURIComponent(sourceId)}/inbox`), {}),
    remove: (appId, sourceId, reason) => postJson(appPath(appId, `/sources/${encodeURIComponent(sourceId)}/remove`), reason ? { reason } : {}),
    erase: (appId, tableId, subject) => apiJson('POST /api/studio-apps/{id}/warehouse/tables/{tableId}/erase', { params: { id: appId, tableId }, body: { subject } }),
};
