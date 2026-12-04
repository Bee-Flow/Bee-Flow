/**
 * A task inside a team project, as GET /api/projects/:id/tasks answers it
 * (server usecases/projects/tasksPresent.js presentTask). The phone reads the
 * fields it shows and edits; links, sources, sprints and estimates stay on
 * the server untouched, because a change sends only the fields it changes.
 */

export type TaskStatus = 'todo' | 'doing' | 'done';
export const TASK_STATUSES: readonly TaskStatus[] = ['todo', 'doing', 'done'];

export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';
export const TASK_PRIORITIES: readonly TaskPriority[] = ['low', 'normal', 'high', 'urgent'];

export interface ChecklistItem {
    id: string;
    text: string;
    done: boolean;
}

export interface ProjectTask {
    id: string;
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    labels: string[];
    checklist: ChecklistItem[];
    /** Position in its column (ascending). */
    sortOrder: number;
    assigneeIds: string[];
    /** `YYYY-MM-DD` or null. */
    dueDate: string | null;
    createdBy: string;
    completedAt: string | null;
    createdAt: string | null;
    updatedAt: string | null;
    /** A sealed field would not open: the title is empty and the task is shown as such. */
    unreadable?: boolean;
}

export type TaskRole = 'owner' | 'editor' | 'viewer';

/** One project's tasks, and the caller's role there. */
export interface TaskBoard {
    tasks: ProjectTask[];
    role: TaskRole | null;
}

/** What a new task is made of (the closed CreateTaskBody accepts these). */
export interface TaskInput {
    title: string;
    description?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    assigneeIds?: string[];
    dueDate?: string | null;
}

/** A change: only the fields it names. */
export type TaskPatch = Partial<TaskInput>;

/** The part of a project the task lists need: where a task lives. */
export interface TaskProject {
    id: string;
    name: string;
}

/** Someone a task can be given to: a member of the project, by name. */
export interface TaskPerson {
    id: string;
    name: string;
}
