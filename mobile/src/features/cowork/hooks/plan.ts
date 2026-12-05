/** A task's fixed steps: read them, test them once and follow the test, approve them, have Bee make them. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { coworkKeys } from '../api/keys';
import { approvePlan, getPlan, getPlanTry, makePlan, startPlanTry } from '../api/plan';
import type { PlanState } from '../model/planTypes';

interface Handlers {
    onSuccess?: () => void;
    onError?: (error: Error) => void;
}

const POLL_MS = 3_000;

/** The steps; read again while Bee makes them or a test of them runs. */
export function usePlan(id: string, enabled = true) {
    return useQuery({
        queryKey: coworkKeys.plan(id),
        queryFn: ({ signal }) => getPlan(id, signal),
        enabled: enabled && Boolean(id),
        staleTime: 15_000,
        retry: 1,
        refetchInterval: (query) => {
            const plan: PlanState | undefined = query.state.data;
            return plan?.job?.status === 'running' || plan?.tried?.status === 'running' ? POLL_MS : false;
        },
    });
}

/** One test, step by step, read until it is over; then the steps say how it went, so they are read again. */
export function usePlanTry(id: string, tryId: string | null) {
    const refresh = useRefreshTask(id);
    return useQuery({
        queryKey: coworkKeys.planTry(id, tryId ?? ''),
        queryFn: async ({ signal }) => {
            const state = await getPlanTry(id, tryId ?? '', signal);
            if (state.done) refresh();
            return state;
        },
        enabled: Boolean(id) && Boolean(tryId),
        refetchInterval: (query) => (query.state.data?.done ? false : POLL_MS),
    });
}

/** Everything a change of the steps touches: the steps, the task, its status and what waits. */
function useRefreshTask(id: string) {
    const queryClient = useQueryClient();
    return () => {
        void queryClient.invalidateQueries({ queryKey: coworkKeys.plan(id) });
        void queryClient.invalidateQueries({ queryKey: coworkKeys.schedule(id) });
        void queryClient.invalidateQueries({ queryKey: coworkKeys.schedules });
        void queryClient.invalidateQueries({ queryKey: coworkKeys.needsYou });
    };
}

export function useStartPlanTry(id: string, onStarted: (tryId: string) => void, handlers: Handlers = {}) {
    return useMutation({
        mutationFn: () => startPlanTry(id),
        onSuccess: ({ tryId }) => onStarted(tryId),
        onError: handlers.onError,
    });
}

export function useApprovePlan(id: string, handlers: Handlers & { onApproved?: (state: PlanState) => void } = {}) {
    const refresh = useRefreshTask(id);
    return useMutation({
        mutationFn: (fingerprint: string) => approvePlan(id, fingerprint),
        onSuccess: (state) => {
            refresh();
            handlers.onApproved?.(state);
        },
        onError: handlers.onError,
    });
}

export function useMakePlan(id: string, handlers: Handlers = {}) {
    const refresh = useRefreshTask(id);
    return useMutation({
        mutationFn: () => makePlan(id),
        onSuccess: () => {
            refresh();
            handlers.onSuccess?.();
        },
        onError: handlers.onError,
    });
}
