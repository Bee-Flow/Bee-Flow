/**
 * The facts My tasks is built from: which projects hold tasks (team projects
 * that are not archived; a Studio Solution holds none), my tasks in each,
 * the projects I may add a task to, and the tasks I just ticked, which stay
 * in the list until I leave so a tick that was not meant can be taken back.
 */

import { isMyTask, type MyProjectTasks, type MyTask, type ProjectTasksState, type TaskProject } from '@/features/projectTasks';

export interface ListedProject extends TaskProject {
    kind: 'workspace' | 'solution' | null;
    archivedAt: string | null;
}

export function taskProjects<P extends ListedProject>(projects: readonly P[]): P[] {
    return projects.filter((p) => p.kind !== 'solution' && !p.archivedAt);
}

export interface MyFacts extends MyProjectTasks {
    failed: boolean;
    retry: () => void;
    canAdd: boolean;
}

export function myFacts(projects: readonly TaskProject[], states: Record<string, ProjectTasksState>, me: string | undefined): Record<string, MyFacts> {
    const out: Record<string, MyFacts> = {};
    for (const p of projects) {
        const state = states[p.id];
        const mine = state?.board && me ? state.board.tasks.filter((x) => isMyTask(x, me)) : null;
        const role = state?.board?.role;
        out[p.id] = {
            myOpenTasks: mine ? mine.filter((x) => x.status !== 'done') : null,
            myTasks: mine,
            failed: state?.failed ?? false,
            retry: state?.retry ?? (() => undefined),
            canAdd: role === 'owner' || role === 'editor',
        };
    }
    return out;
}

/** Still reading: some project's tasks are neither in nor failed. */
export function stillReading(projects: readonly TaskProject[], facts: Record<string, MyFacts>): boolean {
    return projects.some((p) => !facts[p.id]?.myOpenTasks && !facts[p.id]?.failed);
}

/** The open tasks, and the ones ticked here that are done now, where they were. */
export function withTicked(open: readonly MyTask[], all: readonly MyTask[], ticked: ReadonlySet<string>): MyTask[] {
    const openIds = new Set(open.map((item) => item.task.id));
    return [...open, ...all.filter((item) => ticked.has(item.task.id) && !openIds.has(item.task.id))];
}

/** The task as it is now, wherever it moved to. */
export function findTask(all: readonly MyTask[], id: string | null): MyTask | null {
    return id ? (all.find((item) => item.task.id === id) ?? null) : null;
}
