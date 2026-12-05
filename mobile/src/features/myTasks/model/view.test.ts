/** My tasks' facts: which projects hold tasks, my tasks in each, where I may add one, and the ticked ones kept in view. */

import type { MyTask, ProjectTask, ProjectTasksState } from '@/features/projectTasks';

import { findTask, myFacts, stillReading, taskProjects, withTicked } from './view';

const task = (id: string, over: Partial<ProjectTask> = {}): ProjectTask => ({
    id,
    title: id,
    description: '',
    status: 'todo',
    priority: 'normal',
    labels: [],
    checklist: [],
    sortOrder: 0,
    assigneeIds: ['me'],
    dueDate: null,
    createdBy: 'x',
    completedAt: null,
    createdAt: null,
    updatedAt: null,
    ...over,
});

const P = (id: string, over: { kind?: 'workspace' | 'solution' | null; archivedAt?: string | null } = {}) => ({ id, name: id, kind: 'workspace' as const, archivedAt: null, ...over });

describe('My tasks facts', () => {
    it('reads tasks from team projects only, not Solutions or archived ones', () => {
        expect(taskProjects([P('a'), P('s', { kind: 'solution' }), P('old', { archivedAt: '2026-01-01' }), P('legacy', { kind: null })]).map((p) => p.id)).toEqual(['a', 'legacy']);
    });

    it('keeps my open and all my tasks per project, where I may add one, and which failed', () => {
        const states: Record<string, ProjectTasksState> = {
            a: { board: { role: 'editor', tasks: [task('mine'), task('done', { status: 'done' }), task('theirs', { assigneeIds: ['other'] })] }, failed: false, retry: jest.fn() },
            b: { board: undefined, failed: true, retry: jest.fn() },
            c: { board: undefined, failed: false, retry: jest.fn() },
        };
        const facts = myFacts([P('a'), P('b'), P('c')], states, 'me');
        expect(facts.a?.myOpenTasks?.map((x) => x.id)).toEqual(['mine']);
        expect(facts.a?.myTasks?.map((x) => x.id)).toEqual(['mine', 'done']);
        expect(facts.a?.canAdd).toBe(true);
        expect(facts.b).toMatchObject({ failed: true, myOpenTasks: null, canAdd: false });
        expect(stillReading([P('a'), P('b')], facts)).toBe(false);
        expect(stillReading([P('a'), P('c')], facts)).toBe(true);
    });

    it('keeps a task ticked here in view, once', () => {
        const open: MyTask[] = [{ task: task('o'), project: P('a') }];
        const all: MyTask[] = [...open, { task: task('t', { status: 'done' }), project: P('a') }, { task: task('old', { status: 'done' }), project: P('a') }];
        expect(withTicked(open, all, new Set(['t', 'o'])).map((i) => i.task.id)).toEqual(['o', 't']);
        expect(findTask(all, 'old')?.task.status).toBe('done');
        expect(findTask(all, null)).toBeNull();
    });
});
