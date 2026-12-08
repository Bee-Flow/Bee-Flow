// Derived fields of an App Studio table: try rules on sample rows, ask the model for
// rules, and the backfill job that applies the saved rules to the rows already stored.
//
// The four routes: POST …/derive/try, …/derive/propose, POST and GET …/derive/run.

import { apiJson } from './typedRequest';

/** A rule that computes one field (or, for 'code', several) from other fields of the row. */
export type DeriveKind = 'regex' | 'keywords' | 'split' | 'map' | 'expr' | 'code' | 'link';

export interface DeriveWhen {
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
    targets?: string[];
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

export interface DeriveProposal {
    rules: DeriveRule[];
    /** Fields the rules write that the table does not have yet. */
    fields: Array<{ key: string; name: string; type: string }>;
    fill: Record<string, number>;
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
}

export interface DeriveDryRun {
    dryRun: true;
    /** Rows looked at (at most the server's dry-run limit). */
    rows: number;
    /** Rows the table holds. */
    total: number;
    wouldChange: number;
    sample: Array<{ id: string; before: SampleRow; after: SampleRow }>;
    errors: number;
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
export function proposeDerive(appId: string, tableId: string, body: { from: string; goal?: string; targets?: string[]; unmatched?: string[] }): Promise<DeriveProposal> {
    return apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/derive/propose', DeriveProposal>('POST /api/studio-apps/{id}/data/tables/{tableId}/derive/propose', { params: at(appId, tableId), body });
}

/** How many rows the saved rules would change (dry run). */
export function dryRunDerive(appId: string, tableId: string, sample = 5): Promise<DeriveDryRun> {
    return apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/derive/run', DeriveDryRun>('POST /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { params: at(appId, tableId), body: { dryRun: true, sample } });
}

/** Starts the backfill over the stored rows (202 { jobId, status }). */
export function startDeriveRun(appId: string, tableId: string): Promise<{ jobId: string; status: DeriveJobStatus }> {
    return apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { jobId: string; status: DeriveJobStatus }>('POST /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { params: at(appId, tableId), body: { dryRun: false } });
}

/** The table's latest backfill job, or null. */
export async function deriveRunStatus(appId: string, tableId: string): Promise<DeriveJob | null> {
    const body = await apiJson<'GET /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { job?: DeriveJob | null }>('GET /api/studio-apps/{id}/data/tables/{tableId}/derive/run', { params: at(appId, tableId) });
    return body.job ?? null;
}
