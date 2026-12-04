/**
 * The task sheet's form: a draft from a task (or a blank one), the body of a
 * new task, and the change to an existing one, which names only the fields
 * that changed, so a colleague's edit to another field is never overwritten.
 */

import type { ProjectTask, TaskInput, TaskPatch, TaskPriority, TaskStatus } from './types';

export interface TaskDraft {
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    dueDate: string | null;
    assigneeIds: string[];
}

export const TITLE_MAX = 200;

export function draftFrom(task: ProjectTask | null, defaults: Partial<TaskDraft> = {}): TaskDraft {
    if (!task) return { title: '', description: '', status: 'todo', priority: 'normal', dueDate: null, assigneeIds: [], ...defaults };
    return {
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        dueDate: task.dueDate,
        assigneeIds: [...task.assigneeIds],
    };
}

export function draftValid(draft: TaskDraft): boolean {
    const title = draft.title.trim();
    return title.length > 0 && title.length <= TITLE_MAX;
}

/**
 * A new task. Without anyone named, the server gives it to its maker when
 * they work alone in the project and to nobody otherwise, so an empty list is
 * left out rather than sent.
 */
export function inputFrom(draft: TaskDraft): TaskInput {
    return {
        title: draft.title.trim(),
        ...(draft.description.trim() ? { description: draft.description } : {}),
        status: draft.status,
        priority: draft.priority,
        dueDate: draft.dueDate,
        ...(draft.assigneeIds.length ? { assigneeIds: draft.assigneeIds } : {}),
    };
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Only what changed; empty when nothing did. */
export function patchFrom(draft: TaskDraft, task: ProjectTask): TaskPatch {
    const patch: TaskPatch = {};
    if (draft.title.trim() !== task.title) patch.title = draft.title.trim();
    if (draft.description !== task.description) patch.description = draft.description;
    if (draft.status !== task.status) patch.status = draft.status;
    if (draft.priority !== task.priority) patch.priority = draft.priority;
    if (draft.dueDate !== task.dueDate) patch.dueDate = draft.dueDate;
    if (!sameIds(draft.assigneeIds, task.assigneeIds)) patch.assigneeIds = draft.assigneeIds;
    return patch;
}

/** Turn one person on or off in the list of who the task is given to. */
export function toggleAssignee(ids: readonly string[], id: string): string[] {
    return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}
