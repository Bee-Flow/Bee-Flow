/**
 * Contract readers for a project's tasks (routes/projects/tasksHandlers.js
 * board / createTask / updateTask, each row from tasksPresent.js presentTask).
 * A status or priority the server did not list reads as the calm one.
 */

import { field, pick, shapeOf } from '@/core/api/contract';
import { withId } from '@/shared/lib/withId';

import { TASK_PRIORITIES, TASK_STATUSES, type ProjectTask, type TaskBoard, type TaskRole } from '../model/types';

const readChecklistItem = shapeOf({ id: field.str(''), text: field.str(''), done: field.bool(false) });

export const readTask: (raw: unknown) => ProjectTask = shapeOf({
    id: field.str(''),
    title: field.str(''),
    description: field.str(''),
    status: field.oneOf(TASK_STATUSES, 'todo'),
    priority: field.oneOf(TASK_PRIORITIES, 'normal'),
    labels: field.strArray,
    checklist: field.list(readChecklistItem),
    sortOrder: field.num(0),
    assigneeIds: field.strArray,
    dueDate: field.strOrNull,
    createdBy: field.str(''),
    completedAt: field.strOrNull,
    createdAt: field.strOrNull,
    updatedAt: field.strOrNull,
    unreadable: field.optBool,
});

const ROLES: readonly TaskRole[] = ['owner', 'editor', 'viewer'];

/** GET /:id/tasks: `{ tasks, truncated, role }`. */
export function readTaskBoard(raw: unknown): TaskBoard {
    return { tasks: withId(field.list(readTask)(pick(raw, 'tasks'))), role: field.oneOfOrNull(ROLES)(pick(raw, 'role')) };
}

/** POST and PATCH answer `{ task }`. */
export function readTaskAnswer(raw: unknown): ProjectTask | null {
    const task = readTask(pick(raw, 'task'));
    return task.id ? task : null;
}
