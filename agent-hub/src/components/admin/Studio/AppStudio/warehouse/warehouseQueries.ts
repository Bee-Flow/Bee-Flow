// The Sources tab's reads and changes, through react-query: idle without an app id or a
// QueryClientProvider, read again after every change. The api object is injectable (tests).

import { useEffect, useRef } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import type { DataRun, WarehouseApi } from '@/api/studioWarehouse';

/** A run that still waits or loads: the screens that show it read again every few seconds. */
export const isLive = (r: Pick<DataRun, 'status'> | null | undefined): boolean => !!r && (r.status === 'queued' || r.status === 'running');
const FOLLOW_MS = 5_000;
const PUSH_FOLLOW_MS = 10_000;

const keys = {
    overview: (appId: string) => ['studio-warehouse', appId] as const,
    runs: (appId: string, sourceId: string | null) => ['studio-warehouse', appId, 'runs', sourceId ?? ''] as const,
};

type RunOwner = { id: string; lastRun: Pick<DataRun, 'jobId' | 'status'> | null };
const records = ['studio-app-tables', 'studio-app-data', 'studio-measure-current'];

/** A queued job is only a promise. Read row counts, previews, measures and the graph again when it ends. */
export function useFinishedRuns(appId: string | undefined, list: RunOwner[] | undefined, kind: 'load' | 'refresh') {
    const { client } = useOptionalQueryClient();
    const previous = useRef<{ appId: string; list: RunOwner[] } | null>(null);
    useEffect(() => {
        if (!appId || !list) return;
        const old = previous.current;
        previous.current = { appId, list };
        if (old?.appId !== appId || old.list === list) return;
        const before = new Map(old.list.map(({ id, lastRun }) => [id, lastRun]));
        const finished = list.some(({ id, lastRun }) => {
            const prior = before.get(id);
            return lastRun && !isLive(lastRun) && (lastRun.jobId !== prior?.jobId || isLive(prior));
        });
        if (!finished) return;
        // A refresh is observed through the model list itself. Invalidate its children only.
        void client.invalidateQueries({
            queryKey: ['studio-warehouse-models', appId],
            predicate: (q) => kind === 'load' || q.queryKey.length > 2,
        }, { cancelRefetch: false });
        for (const key of records) void client.invalidateQueries({ queryKey: [key, appId] }, { cancelRefetch: false });
    }, [appId, client, list, kind]);
}

export function useWarehouse(api: WarehouseApi, appId: string | undefined) {
    const { client, attached } = useOptionalQueryClient();
    const result = useQuery({
        queryKey: keys.overview(appId ?? ''),
        queryFn: () => api.overview(appId as string),
        enabled: attached && !!appId,
        staleTime: 5_000,
        // A run that waits or runs is followed: the list is read again every few seconds.
        // A source that is sent rows loads when another system sends them, so its tab looks again now and then.
        refetchInterval: (q) => (q.state.data?.sources.some((s) => isLive(s.lastRun)) ? FOLLOW_MS : q.state.data?.sources.some((s) => s.kind === 'push' && s.block === null) ? PUSH_FOLLOW_MS : false),
        retry: false,
    }, client);
    useFinishedRuns(appId, result.data?.sources, 'load');
    return result;
}

export function useWarehouseRuns(api: WarehouseApi, appId: string | undefined, sourceId: string | null) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: keys.runs(appId ?? '', sourceId),
        queryFn: () => api.runs(appId as string, sourceId),
        enabled: attached && !!appId && !!sourceId,
        staleTime: 5_000,
        // The run log follows its own waiting or loading runs until they end, as the list does.
        refetchInterval: (q) => (q.state.data?.some(isLive) ? FOLLOW_MS : false),
        retry: false,
    }, client);
}

/** A read of the app's warehouse under `part` of its key, while `enabled`. */
function useAppRead<R>(appId: string | undefined, part: string, read: (appId: string) => Promise<R>, enabled: boolean, staleTime: number) {
    const { client, attached } = useOptionalQueryClient();
    const connections = part === 'connections' || part === 'integrations' || part === 'db-connections';
    return useQuery({
        queryKey: ['studio-warehouse', appId ?? '', part], queryFn: () => read(appId as string),
        enabled: attached && !!appId && enabled, staleTime, retry: false,
        // The account picker opens in another tab. Even a quick sign-in should appear on return.
        ...(connections && { refetchOnWindowFocus: 'always' as const }),
    }, client);
}

/** The owner's saved connections, by name (the wizard's first step). */
export function useWarehouseConnections(api: WarehouseApi, appId: string | undefined, enabled: boolean) {
    return useAppRead(appId, 'connections', (id) => api.connections(id), enabled, 30_000);
}

/** The integrations the person has connected and their actions that list rows (the wizard's first step). */
export function useWarehouseIntegrations(api: WarehouseApi, appId: string | undefined, enabled: boolean) {
    return useAppRead(appId, 'integrations', (id) => api.integrations(id), enabled, 30_000);
}

/** The owner's saved database connections: id, name, engine, never a secret (the database source's first step). */
export function useDatabaseConnections(api: WarehouseApi, appId: string | undefined, enabled: boolean) {
    return useAppRead(appId, 'db-connections', (id) => api.databaseConnections(id), enabled, 10_000);
}

/** What a database offers a source: its tables and views, or (with a relation) the columns of one. `null`: not yet asked. */
export type Browse = { engine: 'postgres' | 'firebird'; connection?: string; schema?: string; relation?: string };
export function useDatabaseBrowse(api: WarehouseApi, appId: string | undefined, browse: Browse | null) {
    return useAppRead(appId, `db-browse:${JSON.stringify(browse)}`, (id) => api.browseDatabase(id, browse as Browse), browse !== null, 60_000);
}

/** Which sources and raw tables let their person values through to the AI. */
export function useAiValues(api: WarehouseApi, appId: string | undefined) {
    return useAppRead(appId, 'ai-values', (id) => api.aiValues(id), true, 5_000);
}

/** The code of a refused request (`body.code`), when it has one. */
export const codeOf = (e: unknown): string | undefined => (e as { body?: { code?: string }; code?: string } | null)?.body?.code ?? (e as { code?: string } | null)?.code;

/**
 * A change to the sources: afterwards the overview and the runs are read again. So is a change
 * refused because the source is gone (removed in another window): the list then drops it.
 */
export function useWarehouseChange<V, R>(appId: string | undefined, fn: (v: V) => Promise<R>) {
    const { client } = useOptionalQueryClient();
    const readAgain = useRefreshWarehouse(appId);
    return useMutation({
        mutationFn: fn,
        onSuccess: async () => { await readAgain(); },
        onError: async (e) => { if (codeOf(e) === 'source_not_found') await readAgain(); },
    }, client);
}

/** A new source also creates a raw table in the graph and in the transformation input list. */
export function useRefreshWarehouse(appId: string | undefined) {
    const { client } = useOptionalQueryClient();
    return () => Promise.all(['studio-warehouse', 'studio-warehouse-models', ...records].map(
        (key) => client.invalidateQueries({ queryKey: [key, appId ?? ''] }),
    ));
}
