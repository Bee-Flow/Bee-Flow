/** The Cowork queries. Screens call these rather than useQuery. */

import { useQuery } from '@tanstack/react-query';

import {
    getRunReceipt,
    getSchedule,
    getShared,
    listNeedsYou,
    listScheduleRuns,
    listSchedules,
    listShared,
} from '../api/endpoints';
import { coworkKeys } from '../api/keys';
import { isMaking, isRunning } from '../model/taskState';
import type { CoworkSchedule } from '../model/types';

/** Every schedule. A licence or a plan can withhold this; the hub still works. */
export function useSchedules() {
    return useQuery({
        queryKey: coworkKeys.schedules,
        queryFn: ({ signal }) => listSchedules(signal),
        staleTime: 60_000,
        retry: 1,
    });
}

/** "Waiting for you": read when the hub opens and on every pull; a failure leaves the section out. */
export function useNeedsYou() {
    return useQuery({
        queryKey: coworkKeys.needsYou,
        queryFn: ({ signal }) => listNeedsYou(signal),
        staleTime: 30_000,
        retry: 1,
    });
}

/** How often a task that is on the go is read again, until it is over. */
const LIVE_POLL_MS = 4_000;

const isLive = (s: CoworkSchedule | null | undefined): boolean => !!s && (isRunning(s) || isMaking(s.planJob));

export function useSchedule(id: string) {
    return useQuery({
        queryKey: coworkKeys.schedule(id),
        queryFn: ({ signal }) => getSchedule(id, signal),
        enabled: Boolean(id),
        refetchInterval: (query) => (isLive(query.state.data) ? LIVE_POLL_MS : false),
    });
}

/** `live`: the task is on the go, so its history is read again with it (a run that ends lands in it). */
export function useScheduleRuns(id: string, live = false) {
    return useQuery({
        queryKey: coworkKeys.runs(id),
        queryFn: ({ signal }) => listScheduleRuns(id, signal),
        enabled: Boolean(id),
        staleTime: 30_000,
        refetchInterval: live ? LIVE_POLL_MS : false,
    });
}

/** "Shared with you": a failure leaves the section out, like the schedules. */
export function useSharedWithMe() {
    return useQuery({
        queryKey: coworkKeys.shared,
        queryFn: ({ signal }) => listShared(signal),
        staleTime: 60_000,
        retry: 1,
    });
}

export function useSharedItem(id: string) {
    return useQuery({
        queryKey: coworkKeys.sharedItem(id),
        queryFn: ({ signal }) => getShared(id, signal),
        enabled: Boolean(id),
    });
}

/** Only for a run that is open: a receipt per row of a list would be a request per row. */
export function useRunReceipt(id: string, runId: string, enabled: boolean) {
    return useQuery({
        queryKey: coworkKeys.receipt(id, runId),
        queryFn: ({ signal }) => getRunReceipt(id, runId, signal),
        enabled: enabled && Boolean(id) && Boolean(runId),
        staleTime: 60_000,
        retry: false,
    });
}

