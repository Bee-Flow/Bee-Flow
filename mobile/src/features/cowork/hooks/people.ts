/** Sharing a task and handing it over: the lists are read only once the sheet or row needs them. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError } from '@/core/api/client';

import { coworkKeys } from '../api/keys';
import { getColleagues, getShares, handOver, setShares } from '../api/people';
import type { Share } from '../model/people';

interface Handlers {
    onSuccess?: () => void;
    onError?: (error: Error) => void;
}

export function useShares(id: string, enabled = true) {
    return useQuery({ queryKey: coworkKeys.shares(id), queryFn: ({ signal }) => getShares(id, signal), enabled, retry: false });
}

export function useColleagues(id: string, enabled: boolean) {
    return useQuery({ queryKey: coworkKeys.colleagues(id), queryFn: ({ signal }) => getColleagues(id, signal), enabled, retry: false, staleTime: 60_000 });
}

/** Save the whole list; a 409 says it changed meanwhile, so the list is read again. */
export function useSaveShares(id: string, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ shares, expected }: { shares: Share[]; expected: Share[] }) => setShares(id, shares, expected),
        onSuccess: (shares) => {
            queryClient.setQueryData(coworkKeys.shares(id), shares);
            handlers.onSuccess?.();
        },
        onError: (error: Error) => {
            if (error instanceof ApiError && error.status === 409) void queryClient.invalidateQueries({ queryKey: coworkKeys.shares(id) });
            handlers.onError?.(error);
        },
    });
}

/** Hand it over: it leaves the owner's list, so the lists are read again. */
export function useHandOver(id: string, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (toUserId: string) => handOver(id, toUserId),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedules });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.needsYou });
            handlers.onSuccess?.();
        },
        onError: handlers.onError,
    });
}
