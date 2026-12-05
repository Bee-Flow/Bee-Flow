/** A mail task's drafts, and trying it with an example mail; the try is a run, so the runs are read again. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { coworkKeys } from '../api/keys';
import { getMailDrafts, tryMailDraft } from '../api/mailDrafts';

export function useMailDrafts(id: string, enabled: boolean) {
    return useQuery({ queryKey: coworkKeys.mailDrafts(id), queryFn: ({ signal }) => getMailDrafts(id, signal), enabled, staleTime: 60_000, retry: false });
}

export function useTryMailDraft(id: string, handlers: { onSuccess?: () => void; onError?: (error: Error) => void } = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (mail: { subject: string; body: string }) => tryMailDraft(id, mail),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.runs(id) });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedule(id) });
            handlers.onSuccess?.();
        },
        onError: handlers.onError,
    });
}
