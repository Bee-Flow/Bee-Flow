/**
 * A task in words and dates: its status and priority labels, today as a date
 * key, late and due-soon, and whose task it is. The words and dates are the
 * web's own (generated copy in ../mirror, workspace/tasks/taskText.ts); whose
 * task it is and date arithmetic on a key are the phone's, pinned to the web
 * by tasks.lockstep.test.ts.
 */

import type { ProjectTask } from './types';

export * from '../mirror/taskText';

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
