/** A project's board as a list: its columns in order, mine or everyone's, and what a tick does. */

import { byStatus, projectBoard, tickedStatus } from './board';
import type { ProjectTask } from './types';

const task = (id: string, over: Partial<ProjectTask> = {}): ProjectTask => ({
    id,
    title: id,
    description: '',
    status: 'todo',
    priority: 'normal',
    labels: [],
    checklist: [],
    sortOrder: 0,
    assigneeIds: [],
    dueDate: null,
    createdBy: 'someone',
    completedAt: null,
    createdAt: null,
    updatedAt: null,
    ...over,
});

const TASKS = [
    task('late-in-column', { sortOrder: 2000 }),
    task('first', { sortOrder: 1000, assigneeIds: ['me'] }),
    task('doing', { status: 'doing', createdBy: 'me' }),
    task('finished', { status: 'done', assigneeIds: ['other'] }),
];

describe('projectBoard', () => {
    it('lists the columns in board order, each in its own order, and leaves empty ones out', () => {
        expect(projectBoard(TASKS, 'all', 'me').map((g) => [g.status, g.items.map((x) => x.id)])).toEqual([
            ['todo', ['first', 'late-in-column']],
            ['doing', ['doing']],
            ['done', ['finished']],
        ]);
    });

    it('narrows to mine: given to me, or made by me and given to nobody', () => {
        expect(projectBoard(TASKS, 'mine', 'me').map((g) => g.items.map((x) => x.id))).toEqual([['first'], ['doing']]);
        expect(projectBoard(TASKS, 'mine', undefined)).toEqual([]);
    });

    it('groups any item that carries a task', () => {
        const items = TASKS.map((t) => ({ t }));
        expect(byStatus(items, (i) => i.t).map((g) => g.items.length)).toEqual([2, 1, 1]);
    });

    it('ticks an open task done and a done one open again', () => {
        expect(tickedStatus({ status: 'doing' })).toBe('done');
        expect(tickedStatus({ status: 'done' })).toBe('todo');
    });
});
