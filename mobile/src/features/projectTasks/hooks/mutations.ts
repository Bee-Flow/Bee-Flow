/**
 * Project task writes. A change shows at once in that project's list and the
 * server's answer replaces it; a refusal puts the list back. Each refreshes
 * the one project's list, which its Tasks tab and My tasks share.
 */

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { createTask, deleteTask, updateTask } from '../api/endpoints';
import { taskKeys } from '../api/keys';
import type { ProjectTask, TaskBoard, TaskInput, TaskPatch } from '../model/types';

function refresh(queryClient: QueryClient, projectId: string): void {
    void queryClient.invalidateQueries({ queryKey: taskKeys.list(projectId), exact: true });
}

export function useCreateTask(projectId: string) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (input: TaskInput) => createTask(projectId, input),
        onSuccess: (task) => {
            queryClient.setQueryData<TaskBoard>(taskKeys.list(projectId), (held) =>
                held && !held.tasks.some((x) => x.id === task.id) ? { ...held, tasks: [...held.tasks, task] } : held,
            );
            refresh(queryClient, projectId);
        },
    });
}

export interface TaskChange {
    projectId: string;
    id: string;
    patch: TaskPatch;
}

/** Change a task in whichever project it is in. */
export function useUpdateTask() {
    const queryClient = useQueryClient();
    return useMutation<ProjectTask, Error, TaskChange, { previous?: TaskBoard }>({
        mutationFn: ({ projectId, id, patch }) => updateTask(projectId, id, patch),
        onMutate: async ({ projectId, id, patch }) => {
            const key = taskKeys.list(projectId);
            await queryClient.cancelQueries({ queryKey: key, exact: true });
            const previous = queryClient.getQueryData<TaskBoard>(key);
            if (previous) {
                queryClient.setQueryData<TaskBoard>(key, { ...previous, tasks: previous.tasks.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
            }
            return { previous };
        },
        onError: (_err, { projectId }, saved) => {
            if (saved?.previous) queryClient.setQueryData(taskKeys.list(projectId), saved.previous);
        },
        onSettled: (_task, _err, { projectId }) => refresh(queryClient, projectId),
    });
}

export function useDeleteTask(projectId: string) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => deleteTask(projectId, id).then(() => id),
        onSuccess: (id) => {
            queryClient.setQueryData<TaskBoard>(taskKeys.list(projectId), (held) => (held ? { ...held, tasks: held.tasks.filter((x) => x.id !== id) } : held));
            refresh(queryClient, projectId);
        },
    });
}
