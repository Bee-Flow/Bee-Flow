// The model tables of an app (server: routes/studioWarehouse.mts, appStudio/warehouse/modelTables.mts):
// tables built from loaded raw data by a recipe, refreshed next to the live table and swapped in.
// Every call is checked: a refused request throws with the server's sentence.

import { apiJson, type ApiBody } from './typedRequest';
import type { DataRun } from './studioWarehouse';
import type { Grain } from './studioWarehouseSplit';

/** One step of a recipe: an object with one key, its kind (`from`, `filter`, `derive`, …). */
export type RecipeStep = Record<string, unknown>;

/** A column after the steps, with the input columns it reads (its lineage). */
export interface RecipeColumn {
    key: string;
    type: string;
    reads: Array<{ table: string; field: string }>;
    how: string;
}

export interface ModelTableView {
    id: string;
    key: string;
    name: string;
    from: { id: string; name: string } | null;
    steps: Array<{ kind: string; body: unknown }>;
    refresh: string;
    /** `link`: where a link of the table points (its table and the column there). */
    fields: Array<{ key: string; name: string; type: string; link?: { table: string; on: string } }>;
    columns: RecipeColumn[];
    errors: string[];
    rows: number | null;
    access: { roles: string[]; rowRules: string[]; rowFilters: Record<string, string> };
    lastRun: DataRun | null;
    /** New rows a block check held back, waiting for the owner to let them through or not. */
    held?: boolean;
    /** How fresh the table is against its `freshness` setting ('unknown' without one). */
    freshness?: 'fresh' | 'behind' | 'late' | 'unknown';
    /** How many checks a refresh runs. */
    checks?: number;
    /** The checks a refresh runs, as they are set (server: warehouse/modelChecks.mts names the six kinds). */
    checkList?: CheckView[];
    /** When the last refresh that ended well ended (ISO), or null. */
    refreshedAt?: string | null;
    /** What one row is (studioWarehouseSplit.ts), or null when the table does not say. */
    grain?: Grain | null;
    /** The columns whose history is kept, and the column that says when a row's values began; null without. */
    history?: { columns: string[]; changedOn: string | null } | null;
    /** A table in between: one row per pair, two links. */
    bridge?: boolean;
    /** Stored per month, in how many month parts; null when stored plain. */
    storage?: { parts: number } | null;
}

/** A check of a model table: one of six kinds, each warning or holding the refresh. */
export interface CheckView {
    kind: string;
    severity: string;
    name: string | null;
    field: string | null;
    fields: string[];
    /** A grain's words for one row ("an order line"), or null. */
    label?: string | null;
    values: Array<string | number | boolean>;
    min: number | null;
    max: number | null;
    expr: string | null;
    table: string | null;
    toField: string | null;
}

/** What publishing draft steps changes (server: goLive/recipeReconcile.mts publishCounts): counts only. */
export interface PublishCounts {
    rowsLive: number;
    rowsNext: number;
    changed: number;
    added: number;
    removed: number;
    /** Whether rows were matched by a column (else only the totals are compared). */
    byGroup: boolean;
}

/** One thing a change breaks downstream (server: appStudio/warehouse/modelGraph.mts). */
export type ImpactItem =
    | { kind: 'model_table'; tableId: string; name: string; why: 'breaks' | 'follows'; detail?: string }
    | { kind: 'screen'; screenId: string; name: string }
    | { kind: 'measure'; key: string; name: string }
    | { kind: 'reader'; text: string };

/** The app's data as a list: sources, tables, what loads and reads what, and the screens on each table. */
export interface DataGraph {
    /** `rows`: the table's rows as last counted (null: not counted; absent for a source). */
    nodes: Array<{ id: string; key: string; name: string; kind: 'source' | 'raw' | 'model' | 'app'; rows?: number | null }>;
    /** `links`: a relation field of `from` (its key in `field`) points at `to`. */
    edges: Array<{ from: string; to: string; kind: 'loads' | 'reads' | 'links'; field?: string }>;
    screens: Array<{ id: string; name: string; tables: string[] }>;
}

/** The impact list a refused recipe save carries (409 model_fields_in_use), or null for any other refusal. */
export function fieldsInUseOf(e: unknown): ImpactItem[] | null {
    const body = (e as { body?: { code?: unknown; details?: { impact?: unknown } } } | null)?.body;
    if (body?.code !== 'model_fields_in_use' || !Array.isArray(body.details?.impact)) return null;
    return body.details.impact.filter((i): i is ImpactItem => !!i && typeof i === 'object' && typeof (i as { kind?: unknown }).kind === 'string');
}

export interface ModelTablesView {
    version?: number;
    tables: ModelTableView[];
    rawTables: Array<{ id: string; key?: string; name: string; fields: Array<{ key: string; name: string; type: string }> }>;
    /** Local app tables can be targets of a quality rule. */
    referenceTables?: ModelTablesView['rawTables'];
    /** The app roles the owner can give access to. */
    roles: Array<{ key: string; name: string }>;
    /** Whether the assistant in the query editor is on: the box to describe a column in words shows only then. */
    queryAi: boolean;
    /** The most values a step turning values into columns lists (STUDIO_QUERY_PIVOT_MAX_COLUMNS; 0: no cap). */
    pivotMax?: number;
}

interface RecipePreview {
    columns: RecipeColumn[];
    rows: Array<Record<string, unknown>>;
    errors: string[];
    truncated: boolean;
}

/** How many rows one step leaves: `capped` says there are more than `rows`; `problem` is the server's sentence for a step that cannot run. */
export interface StepMeasure { index: number; rows: number | null; capped: boolean; problem: string | null; effect?: StepEffect }

/**
 * What a step does, counted by the server before it is chosen: a merge's rows with a match, without
 * one here and without one there, and the rows each of its four answers leaves; a retype's values per
 * column it could not read (they become empty). `capped`: a count reached the server's cap.
 */
export interface StepEffect {
    matched?: number;
    leftOnly?: number;
    rightOnly?: number;
    outcomes?: { all: number; matched: number; unmatched: number; both: number };
    unreadable?: Record<string, number>;
    capped?: boolean;
}

/** The profile of one column of a step's rows. A personal column shows its values to the owner here. */
interface ColumnStats {
    key: string;
    type: string;
    rows: number;
    filled: number;
    empty: number | null;
    distinct: number;
    min: string | null;
    max: string | null;
    top: Array<{ value: string; count: number }>;
    personal: string | null;
}

export interface StepProfile {
    index: number;
    errors: string[];
    columns: ColumnStats[];
    /** Rows read for the profile; `truncated` says the step has more (the profile is of the first rows only). */
    rows: number;
    truncated: boolean;
    cap: number;
    leftOut: number;
}

/** A value a load could not store, set aside with the text that did not fit. */
interface QuarantinedRow {
    table: string;
    rowKey: string;
    field: string;
    cell: string | null;
    reason: string;
    code: string | null;
    stepId: string | null;
    at: string | null;
    personal: string | null;
}

export interface QuarantineView {
    rows: QuarantinedRow[];
    groups: Array<{ table: string; field: string; reason: string; code: string | null; count: number }>;
    total: number;
    truncated: boolean;
    keptDays: number;
}

/** A row the person gave with the result they want: the values of its columns, then the result as text. */
export interface ColumnExample { values: Record<string, string | number | boolean | null>; output: string }

/** What the server says of a formula for one more column, counted over the whole step (recipeExprPropose.mts). */
export interface ColumnCheck {
    ok: boolean;
    errors: string[];
    name: string;
    expr: string;
    /** The step to add: `{ derive: { <name>: <formula> } }`. */
    step: RecipeStep;
    type: string | null;
    /** The kind of person data the new column carries, or null. */
    personal: string | null;
    reads: string[];
    rows: number | null;
    filled: number | null;
    empty: number | null;
    capped: boolean;
    cap: number;
    examples: { of: number; confirmed: number; wrong: number; unknown: number } | null;
}

type ColumnSuggestion = ColumnCheck & { matched: number; of: number };
export interface ColumnSuggestions { suggestions: ColumnSuggestion[]; searched: number; cut: boolean; columns: string[] }

interface ModelAccessInput {
    roles: string[];
    rowFilters?: Record<string, string>;
    /** What the owner acknowledged of the check of the live app (a published app asks it first). */
    goLiveAcks?: string[];
}

/** The check of the live app asking for acknowledgements before a change of a published app is saved. */
export interface GoLiveAsk {
    sentence: string;
    sentenceMsg?: { key: string; values?: Record<string, string | number> };
    missingAcks: string[];
    /** What the check says, a line per change; `need: 'ack'` for the ones to acknowledge. */
    lines: Array<{ key: string; need: string; text: string; msg?: { key: string; values?: Record<string, unknown> } }>;
}

/** The acknowledgements a refused save asks for (409 golive.needs_ack), or null for any other refusal. */
export function goLiveAskOf(e: unknown): GoLiveAsk | null {
    const body = (e as { body?: { code?: unknown; details?: unknown } } | null)?.body;
    const d = body?.details as Partial<GoLiveAsk> | undefined;
    if (body?.code !== 'golive.needs_ack' || !d || !Array.isArray(d.missingAcks) || !d.missingAcks.length) return null;
    const lines = Array.isArray(d.lines) ? d.lines.filter((l) => !!l && typeof l === 'object' && typeof l.text === 'string') : [];
    return { sentence: String(d.sentence ?? ''), sentenceMsg: d.sentenceMsg, missingAcks: d.missingAcks.map(String), lines };
}

/**
 * How a recipe is saved: `keep`, the columns the table keeps; `confirm`, the owner saw what dropping or
 * renaming fields breaks (fieldsInUseOf) and saves anyway; `publish`, the owner saw the summary of
 * `compare` and publishes: the refresh it starts is not held for this change.
 */
export type CheckInput = ApiBody<'POST /api/studio-apps/{id}/warehouse/models/{tableId}/checks'>;
export type QualityRule = NonNullable<CheckInput['check']>;
export interface RecipeSaveOptions { expectedVersion?: number; keep?: string[]; confirm?: boolean; publish?: boolean }

export interface ModelTablesApi {
    check(appId: string, tableId: string, input: CheckInput): Promise<{ saved: boolean; failures?: number }>;
    list(appId: string): Promise<ModelTablesView>;
    create(appId: string, from: string, name?: string): Promise<{ tableId: string; jobId: string }>;
    preview(appId: string, input: { tableId?: string; steps: RecipeStep[]; upTo?: number }): Promise<RecipePreview>;
    measure(appId: string, input: { tableId?: string; steps: RecipeStep[] }): Promise<{ steps: StepMeasure[]; cap: number }>;
    profile(appId: string, input: { tableId?: string; steps: RecipeStep[]; upTo?: number }): Promise<StepProfile>;
    quarantine(appId: string, tableId: string, steps?: RecipeStep[]): Promise<QuarantineView>;
    columnCheck(appId: string, input: { tableId?: string; steps: RecipeStep[]; upTo?: number; name: string; expr: string; examples?: ColumnExample[] }): Promise<ColumnCheck>;
    columnSuggest(appId: string, input: { tableId?: string; steps: RecipeStep[]; upTo?: number; name?: string; examples: ColumnExample[] }): Promise<ColumnSuggestions>;
    setRecipe(appId: string, tableId: string, steps: RecipeStep[], opts?: RecipeSaveOptions): Promise<{ tableId: string; jobId: string }>;
    /** What publishing draft steps would change: rows changed, new and gone. Nothing is saved. */
    compare(appId: string, tableId: string, steps: RecipeStep[]): Promise<PublishCounts>;
    refresh(appId: string, tableId: string): Promise<{ jobId: string; existing: boolean }>;
    setAccess(appId: string, tableId: string, access: ModelAccessInput): Promise<{ tableId: string; roles: string[] }>;
    /** Let rows a block check held back through (a queued swap), or turn them down. */
    decideHeld(appId: string, tableId: string, decision: 'approve' | 'reject'): Promise<{ decision: string; jobId: string | null }>;
    /** What a change breaks downstream: without `field` the table goes; with `to` the field is renamed. */
    impact(appId: string, change: { tableId: string; field?: string; to?: string }): Promise<{ impact: ImpactItem[] }>;
    graph(appId: string): Promise<DataGraph>;
}

export const modelTablesApi: ModelTablesApi = {
    list: (appId) => apiJson('GET /api/studio-apps/{id}/warehouse/models', { params: { id: appId } }),
    create: (appId, from, name) => apiJson('POST /api/studio-apps/{id}/warehouse/models', { params: { id: appId }, body: name ? { from, name } : { from } }),
    preview: (appId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/models/preview', { params: { id: appId }, body: input }),
    measure: (appId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/query/measure', { params: { id: appId }, body: input }),
    profile: (appId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/query/profile', { params: { id: appId }, body: input }),
    quarantine: (appId, tableId, steps) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/quarantine', { params: { id: appId, tableId }, body: steps ? { steps } : {} }),
    columnCheck: (appId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/query/column-check', { params: { id: appId }, body: input }),
    columnSuggest: (appId, input) => apiJson('POST /api/studio-apps/{id}/warehouse/query/column-suggest', { params: { id: appId }, body: input }),
    check: (appId, tableId, body) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/checks', { params: { id: appId, tableId }, body }),
    setRecipe: (appId, tableId, steps, opts = {}) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/recipe', { params: { id: appId, tableId }, body: { steps, expectedVersion: opts.expectedVersion, ...(opts.keep ? { keep: opts.keep } : {}), ...(opts.confirm ? { confirm: true } : {}), ...(opts.publish ? { publish: true } : {}) } }),
    compare: (appId, tableId, steps) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/compare', { params: { id: appId, tableId }, body: { steps } }),
    refresh: (appId, tableId) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/refresh', { params: { id: appId, tableId }, body: {} }),
    setAccess: (appId, tableId, access) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/access', { params: { id: appId, tableId }, body: { ...access, confirmed: true } }),
    decideHeld: (appId, tableId, decision) => apiJson('POST /api/studio-apps/{id}/warehouse/models/{tableId}/held', { params: { id: appId, tableId }, body: { decision } }),
    impact: (appId, change) => apiJson('POST /api/studio-apps/{id}/warehouse/models/impact', { params: { id: appId }, body: change }),
    graph: (appId) => apiJson('GET /api/studio-apps/{id}/warehouse/graph', { params: { id: appId } }),
};
