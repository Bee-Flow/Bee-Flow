/**
 * A task in words and dates: its status and priority labels, today as a date
 * key, late and due-soon, and whose task it is. The port of the web's
 * workspace/tasks/taskText.ts and taskFilters.ts isMyTask, pinned by
 * taskText.lockstep.test.ts.
 */

import type { TranslateFn } from '@/core/i18n';

import type { ProjectTask, TaskPriority, TaskStatus } from './types';

export function statusLabel(t: TranslateFn, status: TaskStatus): string {
    if (status === 'doing') return t('project_tasks.status_doing', 'In progress');
    if (status === 'done') return t('project_tasks.status_done', 'Done');
    return t('project_tasks.status_todo', 'To do');
}

export function priorityLabel(t: TranslateFn, priority: TaskPriority): string {
    if (priority === 'low') return t('project_tasks.priority_low', 'Low');
    if (priority === 'high') return t('project_tasks.priority_high', 'High');
    if (priority === 'urgent') return t('project_tasks.priority_urgent', 'Urgent');
    return t('project_tasks.priority_normal', 'Normal');
}

/** Today as `YYYY-MM-DD` in the reader's own calendar. */
export function todayKey(now = new Date()): string {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Due before today and not done. */
export function isOverdue(dueDate: string | null, status: TaskStatus, today = todayKey()): boolean {
    return !!dueDate && status !== 'done' && dueDate < today;
}

/** Due today or within the next `days` days, and not done: the quiet warning before "overdue". */
export function isDueSoon(dueDate: string | null, status: TaskStatus, today = todayKey(), days = 2): boolean {
    if (!dueDate || status === 'done' || dueDate < today) return false;
    const limit = new Date(`${today}T00:00:00`);
    if (Number.isNaN(limit.getTime())) return false;
    limit.setDate(limit.getDate() + days);
    return dueDate <= todayKey(limit);
}

/** How urgent a due date reads: 'overdue', 'soon' or null for a calm date (or none). */
export function dueState(dueDate: string | null, status: TaskStatus, today = todayKey()): 'overdue' | 'soon' | null {
    if (isOverdue(dueDate, status, today)) return 'overdue';
    return isDueSoon(dueDate, status, today) ? 'soon' : null;
}

export function formatDue(dueDate: string, locale: string): string {
    const d = new Date(`${dueDate}T00:00:00`);
    return Number.isNaN(d.getTime()) ? dueDate : d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

const RANK: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
export const priorityRank = (p: TaskPriority) => RANK[p];

/** Given to me, or made by me and given to nobody. */
export function isMyTask(task: Pick<ProjectTask, 'assigneeIds' | 'createdBy'>, me: string | null | undefined): boolean {
    if (!me) return false;
    return task.assigneeIds.includes(me) || (task.assigneeIds.length === 0 && task.createdBy === me);
}

/** `YYYY-MM-DD` of the day `days` after `day` (a date key, so no time zone sneaks in). */
export function addDays(day: string, days: number): string {
    const [y = 1970, m = 1, d = 1] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
