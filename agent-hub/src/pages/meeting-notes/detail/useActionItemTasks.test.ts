// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ProjectTask } from '@/api/queries/projectTasks';
import { followedTasks, linkedTasks, withTaskStatus } from './useActionItemTasks';

const task = (id: string, status: ProjectTask['status']) => ({ id, status }) as ProjectTask;
const LINKS = new Map([['ai-1', 't1'], ['ai-2', 't2'], ['ai-9', 'gone']]);

describe('an action item that is in tasks follows its task', () => {
    it('knows each such item\'s task and whether it is done; a task that no longer exists is not followed', () => {
        const followed = followedTasks(LINKS, [task('t1', 'done'), task('t2', 'doing')]);
        expect(followed.get('ai-1')).toEqual({ taskId: 't1', done: true });
        expect(followed.get('ai-2')).toEqual({ taskId: 't2', done: false });
        expect(followed.has('ai-9')).toBe(false);
    });

    it('follows nothing until the project\'s tasks are known', () => {
        expect(followedTasks(LINKS, undefined).size).toBe(0);
    });

    it('ticks the item when its task is done, unticks it when the task is reopened, and leaves other items alone', () => {
        const meeting = { id: 'm1', actionItems: [
            { id: 'ai-1', text: 'Order the keys', done: false },
            { id: 'ai-2', text: 'Call the mover', done: true },
            { id: 'ai-3', text: 'Not a task', done: true },
            { text: 'No id yet', done: false },
        ] };
        const shown = withTaskStatus(meeting, followedTasks(LINKS, [task('t1', 'done'), task('t2', 'todo')]));
        expect(shown.actionItems.map(item => item.done)).toEqual([true, false, true, false]);
        // The stored note is not touched: the task is where the state lives.
        expect(meeting.actionItems[0].done).toBe(false);
        expect(shown.actionItems[2]).toBe(meeting.actionItems[2]);
    });

    it('hands the meeting back as it is when nothing is followed', () => {
        const meeting = { actionItems: [{ id: 'ai-1', done: false }] };
        expect(withTaskStatus(meeting, new Map())).toBe(meeting);
    });
});

describe('an action item whose task was made another way follows it too', () => {
    const made = (id: string, title: string, source: ProjectTask['source'] = null) => ({ id, title, status: 'done', source }) as ProjectTask;
    const items = [
        { id: 'ai-1', text: 'Order the keys.' },
        { id: 'ai-2', text: 'Call the mover' },
        { id: 'ai-3', text: 'Book the van' },
        { id: 'ai-4', text: 'Order the keys' },
    ];

    it('finds the task made by hand with the same words, and the task that says it came from this meeting', () => {
        const tasks = [
            made('t1', '  order the KEYS '),
            made('t2', 'Something else', { kind: 'meeting', id: 'm1', itemId: 'ai-2' }),
            made('t3', 'Book the van', { kind: 'meeting', id: 'other', itemId: 'x' }),
        ];
        const links = linkedTasks(new Map(), tasks, 'm1', items);
        expect(Object.fromEntries(links)).toEqual({ 'ai-1': 't1', 'ai-2': 't2' });
        // The task now drives the tick: done in the project, done in the meeting.
        expect(followedTasks(links, tasks).get('ai-1')).toEqual({ taskId: 't1', done: true });
    });

    it('takes each task once and keeps the links the suggestions already know', () => {
        const tasks = [made('t1', 'Order the keys'), made('t9', 'Call the mover')];
        const links = linkedTasks(new Map([['ai-2', 't7']]), tasks, 'm1', items);
        expect(Object.fromEntries(links)).toEqual({ 'ai-1': 't1', 'ai-2': 't7' });
    });

    it('hands the known links back as they are when nothing else matches or the tasks are not known', () => {
        const known = new Map([['ai-2', 't7']]);
        expect(linkedTasks(known, undefined, 'm1', items)).toBe(known);
        expect(linkedTasks(known, [made('t5', 'Unrelated')], 'm1', items)).toBe(known);
    });
});
