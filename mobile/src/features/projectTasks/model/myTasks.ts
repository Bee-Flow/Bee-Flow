/**
 * What My tasks shows, as data: every open task assigned to me with the
 * project it belongs to, narrowed by the filters (words, one project, only
 * what is late) and grouped by project or by when it is due. The port of the
 * web's projects/frame/myTasksModel.ts, pinned by myTasks.lockstep.test.ts.
 */

import type { TranslateFn } from '@/core/i18n';

import { addDays, priorityRank, todayKey } from './taskText';
import type { ProjectTask, TaskProject } from './types';

export interface MyTask {
    task: ProjectTask;
    project: TaskProject;
}

export type MyTasksGrouping = 'project' | 'due';

export interface MyTasksFilters {
    search: string;
    /** One project's id, or '' for all of them. */
    projectId: string;
    overdueOnly: boolean;
}

export const NO_MY_TASKS_FILTERS: MyTasksFilters = { search: '', projectId: '', overdueOnly: false };

export interface MyTasksGroup {
    id: string;
    title: string;
    /** Set when the group is one project. */
    project: TaskProject | null;
    /** A late group says so. */
    tone: 'danger' | null;
    items: MyTask[];
}

/** What is known about one project's tasks of mine. */
export interface MyProjectTasks {
    /** My open tasks there, when known. */
    myOpenTasks: ProjectTask[] | null;
    /** Every task of mine there, the recently finished ones too, when known. */
    myTasks?: ProjectTask[] | null;
}

/** Every open task of mine in the projects whose tasks are known; `withDone` also the recently finished ones. */
export function collectMyTasks(projects: readonly TaskProject[], facts: Record<string, MyProjectTasks>, withDone = false): MyTask[] {
    return projects.flatMap((project) =>
        ((withDone ? facts[project.id]?.myTasks : facts[project.id]?.myOpenTasks) ?? []).map((task) => ({ task, project })),
    );
}

/** The earliest due date first, no date last; then by priority as the web orders it; then the title. */
function compareMyTasks(a: MyTask, b: MyTask): number {
    const due = (a.task.dueDate || '9999-12-31').localeCompare(b.task.dueDate || '9999-12-31');
    if (due) return due;
    const rank = priorityRank(a.task.priority) - priorityRank(b.task.priority);
    return rank || a.task.title.localeCompare(b.task.title);
}

export function filterMyTasks(items: readonly MyTask[], filters: MyTasksFilters, today = todayKey()): MyTask[] {
    const needle = filters.search.trim().toLocaleLowerCase();
    return items.filter(({ task, project }) => {
        if (filters.projectId && project.id !== filters.projectId) return false;
        if (filters.overdueOnly && !(task.dueDate && task.dueDate < today)) return false;
        if (!needle) return true;
        const words = [task.title, project.name, ...task.labels].join(' ').toLocaleLowerCase();
        return words.includes(needle);
    });
}

type DueBucket = 'overdue' | 'today' | 'week' | 'later' | 'none';

function bucketOf(dueDate: string | null, today: string, weekEnd: string): DueBucket {
    if (!dueDate) return 'none';
    if (dueDate < today) return 'overdue';
    if (dueDate === today) return 'today';
    return dueDate <= weekEnd ? 'week' : 'later';
}

function dueGroups(items: readonly MyTask[], t: TranslateFn, today: string): MyTasksGroup[] {
    const weekEnd = addDays(today, 7);
    const titles: Record<DueBucket, string> = {
        overdue: t('project_frame.my_tasks.due_overdue', 'Overdue'),
        today: t('project_frame.my_tasks.due_today', 'Today'),
        week: t('project_frame.my_tasks.due_week', 'Next 7 days'),
        later: t('project_frame.my_tasks.due_later', 'Later'),
        none: t('project_frame.my_tasks.due_none', 'No due date'),
    };
    const order: DueBucket[] = ['overdue', 'today', 'week', 'later', 'none'];
    return order
        .map((bucket) => ({
            id: `due-${bucket}`,
            title: titles[bucket],
            project: null,
            tone: bucket === 'overdue' ? ('danger' as const) : null,
            items: items.filter(({ task }) => bucketOf(task.dueDate, today, weekEnd) === bucket),
        }))
        .filter((group) => group.items.length > 0);
}

/** The project with the earliest due task first, so what is pressing sits on top either way. */
function projectGroups(items: readonly MyTask[]): MyTasksGroup[] {
    const byProject = new Map<string, MyTasksGroup>();
    for (const item of items) {
        const group = byProject.get(item.project.id) ?? { id: item.project.id, title: item.project.name, project: item.project, tone: null, items: [] };
        group.items.push(item);
        byProject.set(item.project.id, group);
    }
    return [...byProject.values()].sort((a, b) => compareMyTasks(a.items[0]!, b.items[0]!) || a.title.localeCompare(b.title));
}

export function groupMyTasks(items: readonly MyTask[], grouping: MyTasksGrouping, t: TranslateFn, today = todayKey()): MyTasksGroup[] {
    const sorted = [...items].sort(compareMyTasks);
    return grouping === 'due' ? dueGroups(sorted, t, today) : projectGroups(sorted);
}

/** The board as a phone list: my tasks (finished ones too) by status, in the board's column order. */
export function statusGroups(items: readonly MyTask[]): Record<ProjectTask['status'], MyTask[]> {
    const out: Record<ProjectTask['status'], MyTask[]> = { todo: [], doing: [], done: [] };
    for (const item of [...items].sort(compareMyTasks)) out[item.task.status].push(item);
    return out;
}
