// What the Projects place shows about each project without opening it: who is
// in it, my open tasks there, and every open task of mine across my
// projects (the "My tasks" tab). Read from the same per-project lists the
// project page uses (one cache). The tasks of every active project are read, so
// "My tasks" never leaves a project out; the people only for the first cards.

import { useQueries } from '@tanstack/react-query';
import { apiClient } from '@/api/client';
import { usePendingTaskDeletes, withoutDeleting } from '@/api/queries/pendingTaskDeletes';
import type { ProjectTask } from '@/api/queries/projectTasks';
import { projectKeys, type Project, type ProjectMembers } from '@/api/queries/projects';
import { isMyTask } from '../workspace/tasks/taskFilters';

/** The people of at most this many projects are asked about at once; a longer list shows the rest without faces. */
const MAX_PROJECTS = 24;
const enc = encodeURIComponent;

export interface ProjectFacts {
    /** User ids in the project (the owner first), when known. */
    people: Array<{ id: string; name?: string; color?: string }> | null;
    /** My open tasks in the project, when known. */
    myOpenTasks: ProjectTask[] | null;
    /** Every task of mine the project's board holds (also the recently finished ones), when known: "My tasks" as a board. */
    myTasks?: ProjectTask[] | null;
    /** Its tasks could not be read: what is shown is not all there is. */
    tasksFailed?: boolean;
    retryTasks?: () => void;
}

export function useProjectFacts(projects: Project[], me: string | null | undefined): Record<string, ProjectFacts> {
    const active = projects.filter((p) => !p.archivedAt);
    const asked = active.slice(0, MAX_PROJECTS);
    const tasks = useQueries({
        queries: active.map((p) => ({
            queryKey: projectKeys.tasks(p.id),
            staleTime: 60_000,
            queryFn: async ({ signal }: { signal: AbortSignal }) => {
                const body = await apiClient.get<{ tasks?: ProjectTask[]; role?: string }>(`/api/projects/${enc(p.id)}/tasks`, { signal });
                return { tasks: Array.isArray(body?.tasks) ? body!.tasks! : [], role: body?.role || null };
            },
        })),
    });
    const members = useQueries({
        queries: asked.map((p) => ({
            queryKey: projectKeys.members(p.id),
            staleTime: 60_000,
            queryFn: async ({ signal }: { signal: AbortSignal }) => {
                const body = await apiClient.get<Partial<ProjectMembers>>(`/api/projects/${enc(p.id)}/members`, { signal });
                return {
                    ownerId: body?.ownerId || '', organizationId: body?.organizationId,
                    members: body?.members || [], people: body?.people || {}, groups: body?.groups || {},
                } as ProjectMembers;
            },
        })),
    });
    const deleting = usePendingTaskDeletes();
    const out: Record<string, ProjectFacts> = {};
    active.forEach((p, i) => {
        const m = i < asked.length ? members[i]?.data as ProjectMembers | undefined : undefined;
        const tk = tasks[i]?.data as { tasks: ProjectTask[] } | undefined;
        const mine = tk && me ? withoutDeleting(tk.tasks, deleting).filter((x) => isMyTask(x, me)) : null;
        const ids = m ? [...new Set([m.ownerId, ...m.members.filter((x) => x.sharedWithType === 'user').map((x) => x.sharedWithId)].filter(Boolean))] : null;
        out[p.id] = {
            people: ids && m ? ids.map((id) => ({ id, name: m.people[id]?.name, color: m.people[id]?.color })) : null,
            myOpenTasks: mine ? mine.filter((x) => x.status !== 'done') : null,
            myTasks: mine,
            tasksFailed: !!tasks[i]?.isError && !tk,
            retryTasks: () => { void tasks[i]?.refetch(); },
        };
    });
    return out;
}
