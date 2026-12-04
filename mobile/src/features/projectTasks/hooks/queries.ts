/** Project task reads. Screens call these rather than useQuery. */

import { useQueries, useQuery } from '@tanstack/react-query';

import { listProjectTasks } from '../api/endpoints';
import { taskKeys } from '../api/keys';
import type { TaskBoard } from '../model/types';

const FRESH_MS = 60_000;

export function useProjectTasks(projectId: string, enabled = true) {
    return useQuery({
        queryKey: taskKeys.list(projectId),
        queryFn: ({ signal }) => listProjectTasks(projectId, signal),
        enabled: Boolean(projectId) && enabled,
        staleTime: FRESH_MS,
    });
}

export interface ProjectTasksState {
    board: TaskBoard | undefined;
    failed: boolean;
    retry: () => void;
}

/** The tasks of several projects at once (My tasks), each read on its own so one refusal does not hide the rest. */
export function useManyProjectTasks(projectIds: readonly string[]): Record<string, ProjectTasksState> {
    const results = useQueries({
        queries: projectIds.map((id) => ({
            queryKey: taskKeys.list(id),
            queryFn: ({ signal }: { signal: AbortSignal }) => listProjectTasks(id, signal),
            staleTime: FRESH_MS,
        })),
    });
    const out: Record<string, ProjectTasksState> = {};
    projectIds.forEach((id, i) => {
        const r = results[i];
        out[id] = { board: r?.data, failed: Boolean(r?.isError) && !r?.data, retry: () => void r?.refetch() };
    });
    return out;
}
