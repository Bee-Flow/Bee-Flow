// "My tasks" as data (./myTasksModel.ts): the order, the narrowing and the two ways to group.
import { describe, expect, it } from 'vitest';
import type { ProjectTask } from '@/api/queries/projectTasks';
import type { Project } from '@/api/queries/projects';
import type { TranslateFn } from '@/hooks/useTranslation';
import { collectMyTasks, filterMyTasks, groupMyTasks, NO_MY_TASKS_FILTERS, type MyTask } from './myTasksModel';

const t = ((_key: string, fallback?: string) => fallback ?? _key) as TranslateFn;
const project = (id: string, name: string): Project => ({ id, name } as Project);
const task = (id: string, over: Partial<ProjectTask> = {}): ProjectTask => ({
    id, title: `Task ${id}`, description: '', status: 'todo', priority: 'normal', labels: [], checklist: [], sortOrder: 0, source: null,
    assigneeIds: ['me'], links: [], dueDate: null, createdBy: 'me', completedAt: null, createdAt: '', updatedAt: '', ...over,
});

const A = project('a', 'Annual accounts');
const B = project('b', 'Budget 2027');
const items: MyTask[] = [
    { project: A, task: task('a1', { dueDate: '2026-12-05' }) },
    { project: A, task: task('a2', { dueDate: '2026-11-28', labels: ['client'] }) },
    { project: B, task: task('b1', { dueDate: '2026-12-01', priority: 'urgent' }) },
    { project: B, task: task('b2') },
];
const TODAY = '2026-12-01';

describe('myTasksModel', () => {
    it('collects the open tasks of mine with the project each belongs to', () => {
        const facts = { a: { people: null, myOpenTasks: [task('a1')] }, b: { people: null, myOpenTasks: null } };
        expect(collectMyTasks([A, B], facts).map((i) => `${i.project.id}:${i.task.id}`)).toEqual(['a:a1']);
    });

    it('groups by project, the project with the most pressing task first, its tasks earliest due first', () => {
        const groups = groupMyTasks(items, 'project', t, TODAY);
        expect(groups.map((g) => g.title)).toEqual(['Annual accounts', 'Budget 2027']);
        expect(groups[0].project).toBe(A);
        expect(groups[0].items.map((i) => i.task.id)).toEqual(['a2', 'a1']);
        expect(groups[1].items.map((i) => i.task.id)).toEqual(['b1', 'b2']);
    });

    it('groups by due date: overdue, today, the next seven days, later and no date, leaving out empty groups', () => {
        const groups = groupMyTasks(items, 'due', t, TODAY);
        expect(groups.map((g) => [g.title, g.items.map((i) => i.task.id)])).toEqual([
            ['Overdue', ['a2']], ['Today', ['b1']], ['Next 7 days', ['a1']], ['No due date', ['b2']],
        ]);
        expect(groups[0].tone).toBe('danger');
    });

    it('narrows by words (title, project or label), by one project, and to what is late', () => {
        const ids = (over: Partial<typeof NO_MY_TASKS_FILTERS>) => filterMyTasks(items, { ...NO_MY_TASKS_FILTERS, ...over }, TODAY).map((i) => i.task.id);
        expect(ids({ search: 'budget' })).toEqual(['b1', 'b2']);
        expect(ids({ search: 'CLIENT' })).toEqual(['a2']);
        expect(ids({ projectId: 'a' })).toEqual(['a1', 'a2']);
        expect(ids({ overdueOnly: true })).toEqual(['a2']);
    });
    it('puts the higher priority first among tasks due the same day', () => {
        const sameDay: MyTask[] = [
            { project: A, task: task('low', { dueDate: '2026-12-02', priority: 'low' }) },
            { project: A, task: task('urgent', { dueDate: '2026-12-02', priority: 'urgent' }) },
            { project: A, task: task('normal', { dueDate: '2026-12-02', priority: 'normal' }) },
        ];
        expect(groupMyTasks(sameDay, 'project', t, TODAY)[0].items.map((i) => i.task.id)).toEqual(['urgent', 'normal', 'low']);
    });
});
