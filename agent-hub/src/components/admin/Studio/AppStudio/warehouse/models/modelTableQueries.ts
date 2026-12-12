// The model tables' reads and changes, through react-query: idle without an app id or a
// QueryClientProvider, read again after every change, and followed every few seconds while a
// refresh waits or runs. The api objects are injectable (tests).

import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import type { WarehouseApi } from '@/api/studioWarehouse';
import type { ColumnCheck, ModelTablesApi, RecipeStep } from '@/api/studioWarehouseModels';
import { codeOf, isLive, useFinishedRuns } from '../warehouseQueries';

const FOLLOW_MS = 3_000;
const keyOf = (appId: string) => ['studio-warehouse-models', appId] as const;

export function useModelTables(api: ModelTablesApi, appId: string | undefined) {
    const { client, attached } = useOptionalQueryClient();
    const result = useQuery({
        queryKey: keyOf(appId ?? ''),
        queryFn: () => api.list(appId as string),
        enabled: attached && !!appId,
        staleTime: 3_000,
        refetchInterval: (q) => (q.state.data?.tables.some((x) => isLive(x.lastRun)) ? FOLLOW_MS : false),
        retry: false,
    }, client);
    useFinishedRuns(appId, result.data?.tables, 'refresh');
    return result;
}

/** The refreshes of one model table, newest first, from the run log. */
export function useModelRuns(api: WarehouseApi, appId: string | undefined, tableId: string | null) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: [...keyOf(appId ?? ''), 'runs', tableId ?? ''],
        queryFn: async () => (await api.runs(appId as string, null)).filter((r) => r.kind === 'refresh' && r.tableId === tableId),
        enabled: attached && !!appId && !!tableId,
        staleTime: 3_000,
        refetchInterval: (q) => (q.state.data?.some(isLive) ? FOLLOW_MS : false),
        retry: false,
    }, client);
}

/** The rows of a recipe up to a step: a read that changes nothing, asked again for every step chosen. */
export function useRecipePreview(api: ModelTablesApi, appId: string, tableId: string, steps: RecipeStep[], upTo: number) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: [...keyOf(appId), 'preview', tableId, upTo, stepsKey(steps.slice(0, upTo + 1))],
        queryFn: () => api.preview(appId, { tableId, steps, upTo }),
        enabled: attached && !!appId && upTo >= 0 && upTo < steps.length,
        gcTime: 0,
        retry: false,
    }, client);
}

/** The steps as text with the keys of every object in order, so the same steps are the same query. */
function stepsKey(steps: RecipeStep[]): string {
    return JSON.stringify(steps, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x));
}

/** How many rows each step leaves: read again when the steps change, the last answer kept while it does. */
export function useStepMeasure(api: ModelTablesApi, appId: string | undefined, tableId: string, steps: RecipeStep[]) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: [...keyOf(appId ?? ''), 'measure', tableId, stepsKey(steps)],
        queryFn: () => api.measure(appId as string, { tableId, steps }),
        enabled: attached && !!appId && steps.length > 0,
        placeholderData: keepPreviousData,
        staleTime: 30_000,
        retry: false,
    }, client);
}

/** The profile of the columns after one step. */
export function useStepProfile(api: ModelTablesApi, appId: string | undefined, tableId: string, steps: RecipeStep[], upTo: number) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: [...keyOf(appId ?? ''), 'profile', tableId, upTo, stepsKey(steps.slice(0, upTo + 1))],
        queryFn: () => api.profile(appId as string, { tableId, steps, upTo }),
        enabled: attached && !!appId && upTo >= 0 && upTo < steps.length,
        staleTime: 30_000,
        retry: false,
    }, client);
}

/** The values the load of the raw tables of a model table set aside. */
export function useQuarantine(api: ModelTablesApi, appId: string | undefined, tableId: string) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: [...keyOf(appId ?? ''), 'quarantine', tableId],
        queryFn: () => api.quarantine(appId as string, tableId),
        enabled: attached && !!appId,
        staleTime: 10_000,
        retry: false,
    }, client);
}

/** A change to the model tables: afterwards the list (and the runs) are read again. */
export function useModelChange<V, R>(appId: string | undefined, fn: (v: V) => Promise<R>) {
    const { client } = useOptionalQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: async () => { await client.invalidateQueries({ queryKey: keyOf(appId ?? '') }); },
        onError: async (err) => {
            if (codeOf(err) === 'conflict') await client.invalidateQueries({ queryKey: keyOf(appId ?? '') });
        },
    }, client);
}

/** A formula found from examples: a read that changes nothing (the server searches by code and counts over the whole column). */
export function useColumnSuggest(api: ModelTablesApi, appId: string | undefined) {
    const { client } = useOptionalQueryClient();
    return useMutation({ mutationFn: (input: Parameters<ModelTablesApi['columnSuggest']>[1]) => api.columnSuggest(appId as string, input) }, client);
}

/** What the server says of a formula a person typed for one more column, after the step `upTo`; idle while `input` is null. */
export function useColumnCheck(api: ModelTablesApi, appId: string | undefined, after: { tableId: string; steps: RecipeStep[]; upTo: number }, input: { name: string; expr: string } | null) {
    const { tableId, steps, upTo } = after;
    const { client, attached } = useOptionalQueryClient();
    return useQuery<ColumnCheck>({
        queryKey: [...keyOf(appId ?? ''), 'column-check', tableId, upTo, stepsKey(steps.slice(0, upTo + 1)), input?.name ?? '', input?.expr ?? ''],
        queryFn: () => api.columnCheck(appId as string, { tableId, steps, upTo, name: (input as { name: string }).name, expr: (input as { expr: string }).expr }),
        enabled: attached && !!appId && input !== null,
        staleTime: 30_000,
        retry: false,
    }, client);
}

/** What publishing the draft steps changes (rows changed, new and gone): read while the summary is open. */
export function usePublishCounts(api: ModelTablesApi, appId: string | undefined, tableId: string, steps: RecipeStep[]) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: [...keyOf(appId ?? ''), 'publish-counts', tableId, stepsKey(steps)],
        queryFn: () => api.compare(appId as string, tableId, steps),
        enabled: attached && !!appId && steps.length > 0,
        staleTime: 10_000,
        retry: false,
    }, client);
}

/** What uses a column of a model table (screens, other model tables): read while its column panel is open. */
export function useFieldImpact(api: ModelTablesApi, appId: string | undefined, tableId: string, field: string | null) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: [...keyOf(appId ?? ''), 'field-impact', tableId, field ?? ''],
        queryFn: async () => (await api.impact(appId as string, { tableId, field: field as string })).impact,
        enabled: attached && !!appId && !!field,
        staleTime: 30_000,
        retry: false,
    }, client);
}
