// Derived fields of an App Studio table: try rules on sample rows, ask the model for
// rules, and the backfill job that applies the saved rules to the rows already stored.
//
// The four routes: POST …/derive/try, …/derive/propose, POST and GET …/derive/run. The values
// of a field with their counts, and the row count, come from the app's data query (an inline
// aggregate, read as the owner).

import { apiJson } from './typedRequest';

/** A rule that computes one field (or, for 'code' and 'formula', several) from other fields of the row. */
export type DeriveKind = 'regex' | 'keywords' | 'split' | 'map' | 'expr' | 'code' | 'link' | 'formula';

interface DeriveWhen {
    field: string;
    op: 'matches' | 'eq' | 'neq' | 'in' | 'isNull' | 'isNotNull';
    value?: unknown;
}

export interface DeriveRule {
    id: string;
    kind: DeriveKind;
    target?: string;
    from?: string;
    when?: DeriveWhen;
    // regex
    patterns?: string[];
    group?: number;
    flags?: string;
    pick?: 'first' | 'max' | 'min' | 'sum' | 'count' | 'join';
    range?: [number, number];
    otherwise?: unknown;
    // keywords
    cases?: Array<{ value: unknown; patterns: string[] }>;
    // split
    separator?: string;
    position?: number;
    trim?: boolean;
    // map
    values?: Record<string, string>;
    splitBy?: string;
    join?: string;
    // expr
    expr?: string;
    // code
    code?: string;
    /** The fields a code or formula rule fills. */
    targets?: string[];
    // formula: an object with a value per target, from `value` (the text of `from`) and `row`
    formula?: string;
    // link
    table?: string;
    matchField?: string;
    create?: boolean;
}

export type SampleRow = Record<string, unknown>;

export interface DeriveTryResult {
    rows: Array<{ input: SampleRow; output: SampleRow; errors: string[] }>;
    /** Per target: the share of rows the rules filled, 0..1. */
    fill: Record<string, number>;
}

/** A field a proposal needs that the table does not have yet (a select or multiselect with its options). */
interface ProposedField {
    key: string;
    name: string;
    type: string;
    options?: string[];
}

export interface DeriveProposal {
    rules: DeriveRule[];
    /** Fields the rules write that the table does not have yet. */
    fields: ProposedField[];
    /** Per target: the share of the sampled values the rules found something in, 0..1. */
    fill: Record<string, number>;
    /** Per target: how many sampled values got nothing, and the first of them. */
    notFound?: Record<string, { count: number; values: string[] }>;
    /** Rules of the model's answer that were left out, with why. */
    dropped?: Array<{ target: string | null; kind: string | null; reason: string }>;
    /** How many different values the fill was measured on. */
    sampled?: number;
}

/** The body of a proposal: `rows` are sample rows for a table that is new or empty. */
export interface ProposeBody {
    from: string;
    goal?: string;
    targets?: string[];
    unmatched?: string[];
    rows?: SampleRow[];
    /** 'static': fixed rules chosen from the values, no AI model asked; 'formula': one split formula from the model. */
    mode?: 'ai' | 'static' | 'formula';
}

export type DeriveJobStatus = 'running' | 'done' | 'failed' | 'interrupted';

export interface DeriveJob {
    jobId: string;
    status: DeriveJobStatus;
    rows: number;
    done: number;
    changed: number;
    errors: number;
    startedAt?: string;
    endedAt?: string | null;
    error?: string;
    /** The step a failed job stopped in (server deriveBackfill.mts FAILED_STEPS). */
    failedStep?: DeriveJobStep;
}

export type DeriveJobStep = 'read' | 'rules' | 'write' | 'details' | 'unavailable';

export interface DeriveDryRun {
    dryRun: true;
    /** Rows looked at (at most the server's dry-run limit). */
    rows: number;
    /** Rows the table holds. */
    total: number;
    wouldChange: number;
    sample: Array<{ id: string; before: SampleRow; after: SampleRow }>;
    errors: number;
    /** Rows of details tables that would be made or changed. */
    detailsWouldChange?: number;
}

/** What the stored rows may lack: the rules changed since the last finished run (or none ran), or a write could not derive. */
export interface DerivePending {
    rulesChanged: boolean;
    stale: boolean;
}

/** The table's latest backfill job and what is not filled yet. */
export interface DeriveStatus {
    job: DeriveJob | null;
    pending: DerivePending;
}

/** One value of a field and how many rows hold it. */
export interface ValueCount {
    value: string;
    count: number;
}

/** A field the designer made and has not saved yet: a try-out may fill it. */
export interface DraftField {
    key: string;
    type: string;
    name?: string;
}

const at = (appId: string, tableId: string) => ({ id: appId, tableId });

/**
 * Runs unsaved rules on the given rows, or on `sample` stored rows; `fields` are draft fields
 * the rules may fill. No rules (and no rows) gives the stored rows themselves. Nothing is written.
 */
export function tryDerive(appId: string, tableId: string, body: { rules: DeriveRule[]; rows?: SampleRow[]; sample?: number; fields?: DraftField[] }, signal?: AbortSignal): Promise<DeriveTryResult> {
    return apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/derive/try', DeriveTryResult>('POST /api/studio-apps/{id}/data/tables/{tableId}/derive/try', {
        params: at(appId, tableId), body: { ...body, rules: body.rules.map((rule): Record<string, unknown> => ({ ...rule })) }, init: { signal },
    });
}

/** Asks the organisation's model for rules that split `from`. Nothing is stored. */
export function proposeDerive(appId: string, tableId: string, body: ProposeBody): Promise<DeriveProposal> {
    return apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/derive/propose', DeriveProposal>('POST /api/studio-apps/{id}/data/tables/{tableId}/derive/propose', { params: at(appId, tableId), body });
}

/**
 * How many rows the saved rules would change (dry run); with `draft`, unsaved rules (and the draft
 * fields they fill) instead of the saved ones. Nothing is written.
 */
export function dryRunDerive(appId: string, tableId: string, draft?: { rules: DeriveRule[]; fields?: DraftField[] }, signal?: AbortSignal): Promise<DeriveDryRun> {
    const body = draft
        ? { dryRun: true, rules: draft.rules.map((rule): Record<string, unknown> => ({ ...rule })), ...(draft.fields?.length ? { fields: draft.fields } : {}) }
        : { dryRun: true, sample: 5 };
    return apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/derive/run', DeriveDryRun>('POST /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { params: at(appId, tableId), body, init: { signal } });
}

/** Starts the backfill over the stored rows (202 { jobId, status }). */
export function startDeriveRun(appId: string, tableId: string): Promise<{ jobId: string; status: DeriveJobStatus }> {
    return apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { jobId: string; status: DeriveJobStatus }>('POST /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { params: at(appId, tableId), body: { dryRun: false } });
}

/** The table's latest backfill job (or null), and whether its stored rows may lack values. */
export async function deriveRunStatus(appId: string, tableId: string): Promise<DeriveStatus> {
    const body = await apiJson<'GET /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { job?: DeriveJob | null; pending?: Partial<DerivePending> }>('GET /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { params: at(appId, tableId) });
    return { job: body.job ?? null, pending: { rulesChanged: body.pending?.rulesChanged === true, stale: body.pending?.stale === true } };
}

type AggregateRows = { rows?: Array<Record<string, unknown>> };

function runAggregate(appId: string, tableId: string, aggregate: Record<string, unknown>, signal?: AbortSignal): Promise<AggregateRows> {
    return apiJson<'POST /api/studio-apps/{id}/data/query', AggregateRows>('POST /api/studio-apps/{id}/data/query', { params: { id: appId }, body: { tableId, aggregate }, init: { signal } });
}

/** The `limit` most frequent non-empty values of a field, each with how many rows hold it. */
export async function fieldValueCounts(appId: string, tableId: string, field: string, limit: number, signal?: AbortSignal): Promise<ValueCount[]> {
    const res = await runAggregate(appId, tableId, {
        groupBy: [{ field }], aggregates: [{ fn: 'count', as: 'n' }], sort: { field: 'n', dir: 'desc' },
        filters: [{ field, op: 'isNotNull' }], limit,
    }, signal);
    return (res.rows || [])
        .map((row) => ({ value: row[field] === null || row[field] === undefined ? '' : String(row[field]), count: Number(row.n) || 0 }))
        .filter((v) => v.value.trim() !== '');
}

/** How many rows the table holds. */
export async function tableRowCount(appId: string, tableId: string, signal?: AbortSignal): Promise<number> {
    const res = await runAggregate(appId, tableId, { aggregates: [{ fn: 'count', as: 'n' }] }, signal);
    return Number(res.rows?.[0]?.n) || 0;
}
