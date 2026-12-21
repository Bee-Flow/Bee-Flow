import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/api/typedRequest';
import { failure } from './http';
import { runsKeys, type RetryResult } from './runs';
import type { RerunSideEffect } from './rerun';

export type Copy = 'original' | 'current';
type Review = Record<Copy, string> & { planToken: string };
export type VersionComparison = {
    review: Review;
} & Record<Copy, { version: number; actions: RerunSideEffect[] }>;

const endpoint = 'POST /api/automation/{id}/runs/{runId}/retry';

export function useVersionPreviews(id: string) {
    return useMutation({
        mutationFn: async (runId: string): Promise<VersionComparison> => {
            const response = await apiFetch(endpoint, { params: { id, runId }, body: { versionMode: 'compare' } });
            if (!response.ok) throw await failure(response, 'Could not compare versions');
            return response.json();
        },
    });
}

export function useVersionRetry(id: string, runId: string) {
    const client = useQueryClient();
    return useMutation({
        mutationFn: async ({ versionMode, review }: { versionMode: Copy; review: Review }): Promise<RetryResult> => {
            const response = await apiFetch(endpoint, {
                params: { id, runId }, body: { versionMode, review, confirmSideEffects: true, respond: 'created' },
            });
            if (!response.ok) throw await failure(response, 'Could not repeat version');
            return response.json();
        },
        onSuccess: () => { void client.invalidateQueries({ queryKey: runsKeys.all }); },
    });
}
