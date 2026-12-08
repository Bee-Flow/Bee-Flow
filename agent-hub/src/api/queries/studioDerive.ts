// Derived fields of an App Studio table, as queries: sample rows and value counts for the split
// wizard, the live preview of unsaved rules, the model's proposal, the dry run of a design, and the
// backfill job with its progress and what is not filled yet.
// The calls themselves are in ../studioDerive.ts (hand-written until the API types list them).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    deriveRunStatus, dryRunDerive, fieldValueCounts, proposeDerive, startDeriveRun, tableRowCount, tryDerive,
} from '../studioDerive';
import type {
    DeriveDryRun, DeriveProposal, DeriveRule, DeriveStatus, DeriveTryResult, DraftField, ProposeBody, SampleRow, ValueCount,
} from '../studioDerive';

/** How often the job is read again while it runs. */
const DERIVE_POLL_MS = 2000;

const keys = {
    preview: (appId: string, tableId: string, body: string) => ['studioDerive', 'preview', appId, tableId, body] as const,
    job: (appId: string, tableId: string) => ['studioDerive', 'job', appId, tableId] as const,
    rowCount: (appId: string, tableId: string) => ['studioDerive', 'rowCount', appId, tableId] as const,
    values: (appId: string, tableId: string, field: string) => ['studioDerive', 'values', appId, tableId, field] as const,
    draftDryRun: (appId: string, tableId: string, body: string) => ['studioDerive', 'draftDryRun', appId, tableId, body] as const,
};

/** The derive status queries of a table, for whoever starts a run outside this module. */
export const deriveStatusKey = keys.job;

/** How many of a field's most frequent values the wizard lists. */
const TOP_VALUES = 20;

/**
 * The rules run on the sample rows (nothing is written). `rules` and `rows` are the values
 * the caller already debounced: a new key per change, so an answer for an older draft is
 * never shown as the answer for the current one.
 */
export function useDerivePreview(appId: string | null, tableId: string, rules: DeriveRule[], rows: SampleRow[], fields: DraftField[] = []) {
    const body = JSON.stringify({ rules, rows, fields });
    return useQuery<DeriveTryResult, Error>({
        queryKey: keys.preview(appId || '', tableId, body),
        enabled: !!appId && !!tableId && rules.length > 0 && rows.length > 0,
        staleTime: Infinity,
        queryFn: ({ signal }) => tryDerive(appId || '', tableId, { rules, rows, fields }, signal),
    });
}

/** The most frequent stored values of a field, with how many rows hold each. */
export function useFieldValueCounts(appId: string | null, tableId: string, field: string, enabled: boolean) {
    return useQuery<ValueCount[], Error>({
        queryKey: keys.values(appId || '', tableId, field),
        enabled: enabled && !!appId && !!tableId && !!field,
        staleTime: 60_000,
        queryFn: ({ signal }) => fieldValueCounts(appId || '', tableId, field, TOP_VALUES, signal),
    });
}

/** "Propose": rules (and the fields they need) from the model. */
export function useDeriveProposal(appId: string | null, tableId: string) {
    return useMutation<DeriveProposal, Error, ProposeBody>({
        mutationFn: (body) => proposeDerive(appId || '', tableId, body),
    });
}

/** What unsaved rules (with the draft fields they fill) would change over the stored rows; null rules = not asked. */
export function useDraftDryRun(appId: string | null, tableId: string, draft: { rules: DeriveRule[]; fields: DraftField[] } | null) {
    const body = JSON.stringify(draft);
    return useQuery<DeriveDryRun, Error>({
        queryKey: keys.draftDryRun(appId || '', tableId, body),
        enabled: !!appId && !!tableId && !!draft && draft.rules.length > 0,
        staleTime: Infinity,
        retry: false,
        queryFn: ({ signal }) => dryRunDerive(appId || '', tableId, draft || undefined, signal),
    });
}

const running = (status: DeriveStatus | null | undefined) => status?.job?.status === 'running';

/**
 * The table's backfill job and what is not filled yet: read once, then every DERIVE_POLL_MS
 * while a job runs. The poll stops by itself when the job is done, failed or interrupted, and
 * when the caller unmounts.
 */
export function useDeriveJob(appId: string | null, tableId: string, enabled: boolean) {
    return useQuery<DeriveStatus, Error>({
        queryKey: keys.job(appId || '', tableId),
        enabled: enabled && !!appId && !!tableId,
        refetchInterval: (query) => (running(query.state.data) ? DERIVE_POLL_MS : false),
        queryFn: () => deriveRunStatus(appId || '', tableId),
    });
}

/** How many rows the table holds. */
export function useDeriveRowCount(appId: string | null, tableId: string, enabled: boolean) {
    return useQuery<number | null, Error>({
        queryKey: keys.rowCount(appId || '', tableId),
        enabled: enabled && !!appId && !!tableId,
        staleTime: 30_000,
        queryFn: ({ signal }) => tableRowCount(appId || '', tableId, signal),
    });
}

/** Starts the backfill; the job query is read again at once and then follows it. */
export function useStartDeriveRun(appId: string | null, tableId: string) {
    const queryClient = useQueryClient();
    return useMutation<{ jobId: string }, Error, void>({
        mutationFn: () => startDeriveRun(appId || '', tableId),
        onSettled: () => queryClient.invalidateQueries({ queryKey: keys.job(appId || '', tableId) }),
    });
}
