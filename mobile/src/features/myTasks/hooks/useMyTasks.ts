/**
 * Every task of mine across my team projects: the project list, each
 * project's tasks (the same cached list its Tasks tab reads), and what that
 * makes of them. One project that cannot be read is said, never hidden.
 */

import { useCurrentUser } from '@/core/auth/AuthProvider';
import { useProjects } from '@/features/projects';
import { collectMyTasks, useManyProjectTasks } from '@/features/projectTasks';

import { myFacts, stillReading, taskProjects } from '../model/view';

export function useMyTasks() {
    const me = useCurrentUser();
    const projects = useProjects({ staleTime: 60_000 });
    const list = taskProjects(projects.data ?? []);
    const states = useManyProjectTasks(list.map((p) => p.id));
    const facts = myFacts(list, states, me?.id);
    return {
        me: me?.id,
        projects: list,
        facts,
        open: collectMyTasks(list, facts),
        all: collectMyTasks(list, facts, true),
        loading: projects.isLoading || (!projects.isError && stillReading(list, facts) && !list.some((p) => facts[p.id]?.myOpenTasks)),
        projectsError: projects.isError ? projects.error : null,
        reading: stillReading(list, facts),
        refetch: () => Promise.all([projects.refetch(), ...list.map((p) => facts[p.id]?.retry())]),
    };
}

export type MyTasksState = ReturnType<typeof useMyTasks>;
