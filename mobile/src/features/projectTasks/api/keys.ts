/** React Query keys for project tasks: one list per project, shared by its Tasks tab and My tasks. */

export const taskKeys = {
    all: ['projectTasks'] as const,
    list: (projectId: string) => ['projectTasks', projectId] as const,
};
