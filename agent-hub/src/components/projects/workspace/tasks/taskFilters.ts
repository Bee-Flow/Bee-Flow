// Which tasks the list and the board show, and in what order. Pure.

import type { ProjectTask, TaskPriority } from '@/api/queries/projectTasks';
import { isOverdue } from './taskText';

type TaskWho = 'all' | 'me' | 'unassigned' | string;

export interface TaskFilters {
    search?: string;
    who: TaskWho;
    priority: 'all' | TaskPriority;
    /** A label the task must carry; '' for any. */
    label: string;
    overdueOnly: boolean;
}

export const NO_FILTERS: TaskFilters = { who: 'all', priority: 'all', label: '', overdueOnly: false };

export function hasFilters(f: TaskFilters): boolean {
    return !!f.search?.trim() || f.who !== 'all' || f.priority !== 'all' || !!f.label || f.overdueOnly;
}

/** How many of the menu filters are on (the search box is not counted: it shows itself). */
export function activeFilterCount(f: TaskFilters): number {
    return Number(f.who !== 'all') + Number(f.priority !== 'all') + Number(!!f.label) + Number(f.overdueOnly);
}

/**
 * A task of mine, as My tasks and "My open tasks" count it: given to me, or made by me and given to nobody (a task
 * written down in a project with colleagues starts unassigned, and must not vanish from its maker's list).
 */
export function isMyTask(task: Pick<ProjectTask, 'assigneeIds' | 'createdBy'>, me: string | null | undefined): boolean {
    if (!me) return false;
    return task.assigneeIds.includes(me) || (task.assigneeIds.length === 0 && task.createdBy === me);
}

function heldBy(task: ProjectTask, who: TaskWho, me: string | null): boolean {
    if (who === 'all') return true;
    if (who === 'me') return !!me && task.assigneeIds.includes(me);
    if (who === 'unassigned') return task.assigneeIds.length === 0;
    return task.assigneeIds.includes(who);
}

export function applyFilters(tasks: ProjectTask[], f: TaskFilters, me: string | null, today: string): ProjectTask[] {
    return tasks.filter(t => heldBy(t, f.who, me)
        && (f.priority === 'all' || t.priority === f.priority)
        && (!f.label || t.labels.includes(f.label))
        && (!f.overdueOnly || isOverdue(t.dueDate, t.status, today)));
}

/** Every label in use, alphabetically. */
export function allLabels(tasks: ProjectTask[]): string[] {
    return [...new Set(tasks.flatMap(t => t.labels))].sort((a, b) => a.localeCompare(b));
}
