// Cowork reads: the run history of one assigned task, and the mail apps a mail trigger can watch.

import { useQuery } from '@tanstack/react-query';
import { useMayListAgents } from '@/authedApp/useMayListAgents';
import { retryDelay, retryRead } from './coworkPlan';
import { listCoworkAgents, listCoworkMailProviders, listCoworkRuns } from '../coworkApi';
import type { CoworkAgent, CoworkRun } from '../cowork.types';

/** How often a run that goes on is read again. */
const RUN_POLL_MS = 2500;

/**
 * The most recent runs of one item. `reloadKey` is part of the key, so the page
 * bumping it (a run just finished) reads again where the effect used to re-run.
 */
export function useCoworkRunsQuery(coworkId: string | null | undefined, reloadKey: number | undefined) {
    return useQuery<{ runs: CoworkRun[]; total: number }, Error>({
        queryKey: ['cowork', 'runs', coworkId ?? '', reloadKey ?? 0],
        enabled: !!coworkId,
        queryFn: () => listCoworkRuns(coworkId as string),
        staleTime: 0,
        retry: false,
        // While the newest run goes on: it ends in the state it ended in, also when nothing else noticed.
        refetchInterval: ({ state: { data } }) => (data?.runs[0]?.status === 'running' ? RUN_POLL_MS : false),
    });
}

/**
 * The newest run of one item, read again until it is over: for a screen that started one and waits for how it ends.
 * `run` is null until the run shows up; `error` says that it cannot be read (the screen must not wait for ever).
 */
export function useCoworkRunResult(coworkId: string | null) {
    const query = useQuery<CoworkRun | null, Error>({
        queryKey: ['cowork', 'run-result', coworkId ?? ''],
        enabled: !!coworkId,
        queryFn: async () => (await listCoworkRuns(coworkId as string, { limit: 1 })).runs[0] ?? null,
        refetchInterval: ({ state: { data, error } }) => (error || (data && data.status !== 'running') ? false : RUN_POLL_MS),
        staleTime: 0,
        retry: retryRead,
        retryDelay,
    });
    const run = query.data ?? null;
    return { run, over: !!run && run.status !== 'running', error: query.error };
}

/**
 * The mail apps the user has connected, from Cowork's own route: the server
 * answers with the check a save runs, so the settings offer what a save accepts.
 */
export function useCoworkMailProvidersQuery() {
    return useQuery<string[], Error>({
        queryKey: ['cowork', 'mail-providers'],
        queryFn: listCoworkMailProviders,
        staleTime: 60_000,
        retry: false,
    });
}

const NO_AGENTS: CoworkAgent[] = [];

/** The agents a cowork item may run as; a refusal or a failure is none (the picker then hides). */
export function useCoworkAgents(wanted = true): CoworkAgent[] {
    // The list is the agent builder's: asking for it as a member is a refusal the screen would only swallow.
    const mayList = useMayListAgents();
    const enabled = wanted && mayList;
    const query = useQuery<CoworkAgent[]>({
        queryKey: ['cowork', 'agents'],
        enabled,
        staleTime: 0,
        retry: false,
        queryFn: async () => {
            try {
                return await listCoworkAgents();
            } catch {
                return NO_AGENTS;
            }
        },
    });
    return enabled ? query.data ?? NO_AGENTS : NO_AGENTS;
}
