/**
 * What My tasks shows, as data: every open task assigned to me with the
 * project it belongs to, narrowed by the filters (words, one project, only
 * what is late) and grouped by project or by when it is due. The model is the
 * web's own (generated copy in ../mirror, projects/frame/myTasksModel.ts);
 * the board's status lists are the phone's.
 */

import { priorityRank } from './taskText';
import type { ProjectFacts, ProjectTask } from './webTypes';
import type { MyTask } from '../mirror/myTasksModel';

export * from '../mirror/myTasksModel';

/** What is known about one project's tasks of mine. */
export type MyProjectTasks = ProjectFacts;

/** The board as a phone list: my tasks (finished ones too) by status, earliest due, then priority, then title. */
export function statusGroups(items: readonly MyTask[]): Record<ProjectTask['status'], MyTask[]> {
    const out: Record<ProjectTask['status'], MyTask[]> = { todo: [], doing: [], done: [] };
    const order = (a: MyTask, b: MyTask) =>
        (a.task.dueDate || '9999-12-31').localeCompare(b.task.dueDate || '9999-12-31') ||
        priorityRank(a.task.priority) - priorityRank(b.task.priority) ||
        a.task.title.localeCompare(b.task.title);
    for (const item of [...items].sort(order)) out[item.task.status].push(item);
    return out;
}
