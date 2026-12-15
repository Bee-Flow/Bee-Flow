// One opened task (components/cowork/task/CoworkTaskView.tsx): the item itself, read on its own so the sheet needs
// nothing from the page, what its owner does with it (run now, pause, delete, a new budget or a change), and what it
// cost in AI this month. Every change reads Cowork again (keys under 'cowork'), so the list, Home and the sheet agree.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiJson, type ApiBody } from './typedRequest';
import { ApiError } from './client';
import type { CoworkItem } from './cowork.types';
import { isMaking, isRunning } from './coworkState';
import { stopCowork } from './coworkApi';
import { waitingForFirstRun } from '@/utils/coworkTaskState';

/**
 * How often an item that is on the go is read again, until it no longer is (the server ends every run: a run whose server
 * stopped is closed as well). One that is not is read now and then, so a run its clock starts is noticed.
 */
const LIVE_POLL_MS = 4000;
const QUIET_POLL_MS = 30_000;
/** Right after "Run now" the server may not have marked the run yet: this long the item counts as running. */
const STARTING_MS = 30_000;

const coworkItemKey = (id: string) => ['cowork', 'item', id] as const;
const startedKey = (id: string) => ['cowork-started', id] as const;

/** "Run now" was pressed: when, and how many runs the item had by then. */
interface StartedMark { at: number; runCount: number }

/** The item as it is, or running while the run that was just started has not shown up in it yet. */
function withStart(item: CoworkItem, mark: StartedMark | undefined): CoworkItem {
    const waits = !!mark && Date.now() - mark.at < STARTING_MS && item.runCount === mark.runCount && !isRunning(item);
    return waits ? { ...item, lastStatus: 'running' } : item;
}

/** Everything Cowork shows besides this item itself. */
const besideItem = (id: string) => ({
    queryKey: ['cowork'],
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => !(queryKey[1] === 'item' && queryKey[2] === id),
});

/** A timer this far ahead at most; a later time is caught by the quiet reads. */
const LONGEST_WAIT_MS = 6 * 60 * 60_000;

/**
 * Its planned time came while the page is open: what the page says depends on the clock ("Starting"), so it is drawn
 * again then, and the item is read at once (and then often, as one that waits for its first run).
 */
function useDueRedraw(id: string, item: CoworkItem | null | undefined) {
    const client = useQueryClient();
    const [, redraw] = useState(0);
    const at = item?.isActive && !item.lastRunAt ? item.nextRunAt : null;
    useEffect(() => {
        const wait = Date.parse(at ?? '') - Date.now();
        if (!(wait > 0 && wait <= LONGEST_WAIT_MS)) return undefined;
        const timer = setTimeout(() => {
            redraw((n) => n + 1);
            void client.invalidateQueries({ queryKey: coworkItemKey(id), exact: true });
        }, wait + 250);
        return () => clearTimeout(timer);
    }, [at, id, client]);
}

/**
 * The item, or null when it is not the reader's own (gone, or someone else's: shared with them, or not at all). Read
 * again until a run of it, or the making of its steps, is over; what else shows it is then read again too.
 */
export function useCoworkItem(id: string) {
    const client = useQueryClient();
    const query = useQuery<CoworkItem | null, Error>({
        queryKey: coworkItemKey(id),
        queryFn: async () => {
            try {
                const before = client.getQueryData<CoworkItem | null>(coworkItemKey(id));
                const read = await apiJson<'GET /api/cowork/{id}', CoworkItem>('GET /api/cowork/{id}', { params: { id } });
                const item = withStart(read, client.getQueryData<StartedMark>(startedKey(id)));
                if (isRunning(before) && !isRunning(item)) void client.invalidateQueries(besideItem(id));
                return item;
            } catch (e) {
                if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return null;
                throw e;
            }
        },
        staleTime: 0,
        retry: false,
        refetchInterval: ({ state: { data } }) => {
            if (!data) return false;
            return isRunning(data) || isMaking(data.planJob) || waitingForFirstRun(data) ? LIVE_POLL_MS : QUIET_POLL_MS;
        },
    });
    useDueRedraw(id, query.data);
    return query;
}

export type CoworkItemChange = ApiBody<'PUT /api/cowork/{id}'>;

/** Rewording is allowed to replace a held setup only. Check the latest view even during a
 * rolling upgrade, and ask the store to enforce the same restriction at delete time. */
export async function discardCoworkSetup(id: string) {
    const params = { id };
    const item = await apiJson<'GET /api/cowork/{id}', CoworkItem>('GET /api/cowork/{id}', { params });
    const held = item?.setup?.steps === 'wanted' || item?.setup?.steps === 'failed';
    if (!held || item.id !== id || item.runCount !== 0 || item.lastRunAt || item.planId || isRunning(item) || isMaking(item.planJob)) throw new Error();
    const result = await apiJson<'DELETE /api/cowork/{id}', { success?: boolean }>('DELETE /api/cowork/{id}', { params, query: { onlySetup: 'true' } });
    if (result?.success !== true) throw new Error();
}

/** A missing row can produce HTTP 200 with success: false. Never confirm or rebuild on that response. */
async function changeItem(id: string, body: CoworkItemChange) {
    const result = await apiJson<'PUT /api/cowork/{id}', { success?: boolean } | null>('PUT /api/cowork/{id}', { params: { id }, body });
    if (result?.success !== true) throw new Error();
    return result;
}

/**
 * What the owner does with the item. Each answer reads Cowork again, and with it the sidebar's and the bell's counts,
 * which are counted from the same list (components/cowork/workCounts.ts). `onRemoved` runs as soon
 * as the delete succeeded, before anything is read again: the task's own read then answers "gone", and a page that
 * waited for a per-call callback would already have swapped to that state and dropped it.
 */
export function useCoworkItemActions(id: string, { onRemoved }: { onRemoved?: () => void } = {}) {
    const client = useQueryClient();
    const settle = () => client.invalidateQueries({ queryKey: ['cowork'] });
    const params = { id };
    return {
        runNow: useMutation<unknown, Error, void, CoworkItem | null | undefined>({
            mutationFn: async () => {
                const result = await apiJson<'POST /api/cowork/{id}/run-now', { success?: boolean }>('POST /api/cowork/{id}/run-now', { params, body: {} });
                if (result?.success !== true) throw new Error();
                return result;
            },
            // Running from the press on: the run shows up in the item a moment later, and a refusal puts it back.
            onMutate: () => {
                const item = client.getQueryData<CoworkItem | null>(coworkItemKey(id));
                client.setQueryData<StartedMark>(startedKey(id), { at: Date.now(), runCount: item?.runCount ?? 0 });
                if (item) client.setQueryData<CoworkItem | null>(coworkItemKey(id), (now) => (now ? { ...now, lastStatus: 'running' } : now));
                return item;
            },
            onError: (_error, _variables, before) => {
                client.removeQueries({ queryKey: startedKey(id) });
                // A failed refresh must not leave the optimistic flag stuck. Preserve a newer run or edit.
                if (before) client.setQueryData<CoworkItem | null>(coworkItemKey(id), now =>
                    now?.lastStatus === 'running' && now.runCount === before.runCount && now.lastRunAt === before.lastRunAt
                        ? { ...now, lastStatus: before.lastStatus } : now);
            },
            onSettled: settle,
        }),
        /** Pause or resume. Refused ('cowork_time_passed') when there is nothing to resume: it ran, or its time passed. */
        toggle: useMutation<{ isActive?: boolean }, Error, void>({
            mutationFn: () => apiJson<'POST /api/cowork/{id}/toggle', { isActive?: boolean }>('POST /api/cowork/{id}/toggle', { params, body: {} }), onSuccess: settle,
        }),
        /** Stop what is on the go: the making of its steps, their test, or its run. */
        stop: useMutation<{ stopped: boolean; what?: 'making' | 'test' | 'run' }, Error, void>({
            mutationFn: () => stopCowork(id),
            onSettled: () => { client.removeQueries({ queryKey: startedKey(id) }); return settle(); },
        }),
        remove: useMutation<unknown, Error, void>({
            mutationFn: async () => {
                const result = await apiJson<'DELETE /api/cowork/{id}', { success?: boolean }>('DELETE /api/cowork/{id}', { params });
                if (result?.success !== true) throw new Error();
                return result;
            },
            onSuccess: () => { onRemoved?.(); return settle(); },
        }),
        change: useMutation<unknown, Error, CoworkItemChange>({ mutationFn: body => changeItem(id, body), onSettled: settle }),
    };
}

/** One thing a task remembers from one run to the next (server usecases/coworkMemory.mts). */
export interface TaskMemory { id: string; text: string; at: string | null }

/** What the task remembers, read when its row is opened; clearing it can be undone. */
export function useCoworkMemory(id: string, enabled: boolean) {
    const client = useQueryClient();
    const key = ['cowork', 'memory', id] as const;
    const query = useQuery<TaskMemory[], Error>({
        queryKey: key,
        enabled,
        queryFn: async () => (await apiJson<'GET /api/cowork/{id}/memory', { memories?: TaskMemory[] }>('GET /api/cowork/{id}/memory', { params: { id } })).memories ?? [],
        retry: false,
    });
    const settle = () => client.invalidateQueries({ queryKey: key });
    const clear = useMutation<{ cleared: string[] }, Error, void>({
        mutationFn: () => apiJson<'POST /api/cowork/{id}/memory/clear', { cleared: string[] }>('POST /api/cowork/{id}/memory/clear', { params: { id }, body: {} }),
        onSuccess: settle,
    });
    const restore = useMutation<unknown, Error, string[]>({
        mutationFn: (ids) => apiJson('POST /api/cowork/{id}/memory/restore', { params: { id }, body: { ids } }),
        onSuccess: settle,
    });
    return { query, clear, restore };
}

interface MonthCost { byCurrency: Record<string, number>; calls: number }

/** What the item cost in AI this calendar month, in euros; null when it could not be read. */
export function useCoworkMonthCost(id: string, enabled: boolean) {
    return useQuery<number | null, Error>({
        queryKey: ['cowork', 'month-cost', id],
        enabled,
        queryFn: async () => {
            const stats = await apiJson<'GET /api/cowork/{id}/stats', { costThisMonth?: MonthCost | null }>('GET /api/cowork/{id}/stats', { params: { id } });
            const euros = stats.costThisMonth?.byCurrency?.EUR;
            return typeof euros === 'number' ? euros : stats.costThisMonth ? 0 : null;
        },
        retry: false,
    });
}
