/** The task form: a blank or a task's draft, a new task's body, and a change that names only what changed. */

import { draftFrom, draftValid, inputFrom, patchFrom, toggleAssignee } from './draft';
import type { ProjectTask } from './types';

const TASK: ProjectTask = {
    id: 't1',
    title: 'Send the offer',
    description: 'To the client',
    status: 'todo',
    priority: 'normal',
    labels: ['sales'],
    checklist: [],
    sortOrder: 1,
    assigneeIds: ['u1', 'u2'],
    dueDate: '2026-12-10',
    createdBy: 'u1',
    completedAt: null,
    createdAt: null,
    updatedAt: null,
};

describe('task draft', () => {
    it('starts blank, or from the task', () => {
        expect(draftFrom(null, { assigneeIds: ['me'] })).toEqual({ title: '', description: '', status: 'todo', priority: 'normal', dueDate: null, assigneeIds: ['me'] });
        expect(draftFrom(TASK)).toMatchObject({ title: 'Send the offer', assigneeIds: ['u1', 'u2'], dueDate: '2026-12-10' });
    });

    it('needs a title of at most 200 characters', () => {
        expect(draftValid(draftFrom(null))).toBe(false);
        expect(draftValid({ ...draftFrom(null), title: '  x ' })).toBe(true);
        expect(draftValid({ ...draftFrom(null), title: 'x'.repeat(201) })).toBe(false);
    });

    it('makes a new task without an empty description or assignee list', () => {
        expect(inputFrom({ ...draftFrom(null), title: ' Call back ' })).toEqual({ title: 'Call back', status: 'todo', priority: 'normal', dueDate: null });
        expect(inputFrom({ ...draftFrom(null), title: 'x', description: 'why', assigneeIds: ['u3'] })).toMatchObject({ description: 'why', assigneeIds: ['u3'] });
    });

    it('changes only what changed, people in any order being the same people', () => {
        expect(patchFrom(draftFrom(TASK), TASK)).toEqual({});
        expect(patchFrom({ ...draftFrom(TASK), assigneeIds: ['u2', 'u1'] }, TASK)).toEqual({});
        expect(patchFrom({ ...draftFrom(TASK), status: 'done', dueDate: null, assigneeIds: ['u2'] }, TASK)).toEqual({ status: 'done', dueDate: null, assigneeIds: ['u2'] });
    });

    it('turns a person on and off', () => {
        expect(toggleAssignee(['a'], 'b')).toEqual(['a', 'b']);
        expect(toggleAssignee(['a', 'b'], 'a')).toEqual(['b']);
    });
});
