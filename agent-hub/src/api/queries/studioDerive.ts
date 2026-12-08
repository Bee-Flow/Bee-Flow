// Derived fields of an App Studio table, as queries: sample rows for the split wizard, the
// live preview of unsaved rules, the model's proposal, and the backfill job with its progress.
// The calls themselves are in ../studioDerive.ts (hand-written until the API types list them).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    deriveRunStatus, dryRunDerive, proposeDerive, startDeriveRun, tryDerive,
} from '../studioDerive';
import type { DeriveJob, DeriveProposal, DeriveRule, DeriveTryResult, DraftField, SampleRow } from '../studioDerive';

/** How many stored rows the wizard reads to find distinct sample values. */
const SAMPLE_ROWS = 200;
/** How often the job is read again while it runs. */
export const DERIVE_POLL_MS = 2000;

const keys = {
    sample: (appId: string, tableId: string) => ['studioDerive', 'sample', appId, tableId] as const,
    preview: (appId: string, tableId: string, body: string) => ['studioDerive', 'preview', appId, tableId, body] as const,
    job: (appId: string, tableId: string) => ['studioDerive', 'job', appId, tableId] as const,
    dryRun: (appId: string, tableId: string) => ['studioDerive', 'dryRun', appId, tableId] as const,
};

/** Stored rows of the table (no rules run), for the sample values of a field. */
export function useDeriveSampleRows(appId: string | null, tableId: string, enabled: boolean) {
    return useQuery<SampleRow[], Error>({
        queryKey: keys.sample(appId || '', tableId),
        enabled: enabled && !!appId && !!tableId,
        staleTime: 60_000,
        queryFn: async ({ signal }) => {
            const res = await tryDerive(appId || '', tableId, { rules: [], sample: SAMPLE_ROWS }, signal);
            return (res.rows || []).map((r) => r.input || {});
        },
    });
}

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

/** "Propose": rules (and the fields they need) from the model. */
export function useDeriveProposal(appId: string | null, tableId: string) {
    return useMutation<DeriveProposal, Error, { from: string; goal?: string; targets?: string[]; unmatched?: string[] }>({
        mutationFn: (body) => proposeDerive(appId || '', tableId, body),
    });
}

const running = (job: DeriveJob | null | undefined) => job?.status === 'running';

/**
 * The table's backfill job: read once, then every DERIVE_POLL_MS while it runs. The poll
 * stops by itself when the job is done, failed or interrupted, and when the caller unmounts.
 */
export function useDeriveJob(appId: string | null, tableId: string, enabled: boolean) {
    return useQuery<DeriveJob | null, Error>({
        queryKey: keys.job(appId || '', tableId),
        enabled: enabled && !!appId && !!tableId,
        refetchInterval: (query) => (running(query.state.data) ? DERIVE_POLL_MS : false),
        queryFn: () => deriveRunStatus(appId || '', tableId),
    });
}

/** How many stored rows the backfill would go over (a dry run on a small sample). */
export function useDeriveRowCount(appId: string | null, tableId: string, enabled: boolean) {
    return useQuery<number | null, Error>({
        queryKey: keys.dryRun(appId || '', tableId),
        enabled: enabled && !!appId && !!tableId,
        staleTime: 30_000,
        queryFn: async () => {
            const res = await dryRunDerive(appId || '', tableId);
            return typeof res?.total === 'number' ? res.total : null;
        },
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
