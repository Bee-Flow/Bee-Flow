/**
 * A project's tasks as the phone lists them: its board's columns (To do,
 * In progress, Done) one under the other, each in the board's own order,
 * narrowed to mine or shown for everyone (the web's "Given to me" / "All tasks").
 */

import { isMyTask } from './taskText';
import { TASK_STATUSES, type ProjectTask, type TaskStatus } from './types';

export type TaskWho = 'mine' | 'all';

export interface StatusGroup<T> {
    status: TaskStatus;
    items: T[];
}

/** Non-empty columns in board order; `of` finds the task in each item. */
export function byStatus<T>(items: readonly T[], of: (item: T) => ProjectTask): StatusGroup<T>[] {
    return TASK_STATUSES.map((status) => ({
        status,
        items: items.filter((item) => of(item).status === status).sort((a, b) => of(a).sortOrder - of(b).sortOrder),
    })).filter((group) => group.items.length > 0);
}

export function projectBoard(tasks: readonly ProjectTask[], who: TaskWho, me: string | undefined): StatusGroup<ProjectTask>[] {
    const shown = who === 'mine' ? tasks.filter((task) => isMyTask(task, me)) : tasks;
    return byStatus(shown, (task) => task);
}

/** Ticking a task: done when it was open, to do again when it was done. */
export function tickedStatus(task: Pick<ProjectTask, 'status'>): TaskStatus {
    return task.status === 'done' ? 'todo' : 'done';
}
