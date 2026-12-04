/**
 * The task words, My tasks and My work run beside the web's own modules on
 * the same fixtures (differential): agent-hub projects/workspace/tasks/
 * taskText.ts and taskFilters.ts isMyTask, projects/frame/myTasksModel.ts and
 * projects/frame/myWorkModel.ts.
 */

import { translate } from '@/core/i18n';
import { loadWebFunctions, loadWebModule } from '@/shared/testing/webModule';

import * as myTasks from './myTasks';
import * as myWork from './myWork';
import * as text from './taskText';
import type { ProjectTask, TaskPriority, TaskStatus } from './types';

type Fn = (...args: never[]) => unknown;
const webText = loadWebModule<Record<string, Fn>>('components/projects/workspace/tasks/taskText.ts');
const webFilters = loadWebFunctions<{ isMyTask: Fn }>('components/projects/workspace/tasks/taskFilters.ts', ['isMyTask']);
const webMyTasks = loadWebModule<Record<string, Fn>>('components/projects/frame/myTasksModel.ts', {
    priorityRank: webText.priorityRank,
    todayKey: webText.todayKey,
});
const webMyWork = loadWebModule<Record<string, Fn>>('components/projects/frame/myWorkModel.ts', { todayKey: webText.todayKey });

const call = (fn: Fn | undefined, ...args: unknown[]) => (fn as unknown as (...a: unknown[]) => unknown)(...args);

function task(id: string, over: Partial<ProjectTask> = {}): ProjectTask {
    return {
        id,
        title: `Task ${id}`,
        description: '',
        status: 'todo',
        priority: 'normal',
        labels: [],
        checklist: [],
        sortOrder: 0,
        assigneeIds: ['me'],
        dueDate: null,
        createdBy: 'me',
        completedAt: null,
        createdAt: null,
        updatedAt: null,
        ...over,
    };
}

const A = { id: 'pa', name: 'Alpha' };
const B = { id: 'pb', name: 'Beta' };
const TODAY = '2026-12-04';
const ITEMS: myTasks.MyTask[] = [
    { project: A, task: task('a1', { dueDate: '2026-12-01', priority: 'low', labels: ['invoice'] }) },
    { project: A, task: task('a2', { dueDate: '2026-12-04', priority: 'urgent' }) },
    { project: B, task: task('b1', { dueDate: '2026-12-01', priority: 'urgent' }) },
    { project: B, task: task('b2', { dueDate: '2026-12-09' }) },
    { project: B, task: task('b3', { dueDate: '2027-01-20', title: 'Zebra' }) },
    { project: A, task: task('a3', { title: 'Apple' }) },
    { project: A, task: task('a4', { status: 'done', dueDate: '2026-12-05' }) },
];
const ids = (list: unknown) => (list as myTasks.MyTask[]).map((i) => i.task.id);

describe('task words and dates, as the web', () => {
    it('labels every status and priority the same', () => {
        for (const s of ['todo', 'doing', 'done'] as TaskStatus[]) expect(text.statusLabel(translate, s)).toBe(call(webText.statusLabel, translate, s));
        for (const p of ['low', 'normal', 'high', 'urgent'] as TaskPriority[]) {
            expect(text.priorityLabel(translate, p)).toBe(call(webText.priorityLabel, translate, p));
            expect(text.priorityRank(p)).toBe(call(webText.priorityRank, p));
        }
    });

    it('reads late, soon and today the same', () => {
        const now = new Date(2026, 11, 4, 23, 30);
        expect(text.todayKey(now)).toBe(call(webText.todayKey, now));
        for (const due of [null, '2026-12-01', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2027-01-01']) {
            for (const status of ['todo', 'done'] as TaskStatus[]) {
                expect(text.isOverdue(due, status, TODAY)).toBe(call(webText.isOverdue, due, status, TODAY));
                expect(text.isDueSoon(due, status, TODAY)).toBe(call(webText.isDueSoon, due, status, TODAY));
                expect(text.dueState(due, status, TODAY)).toBe(call(webText.dueState, due, status, TODAY));
            }
        }
        expect(text.formatDue('2026-12-04', 'en-GB')).toBe(call(webText.formatDue, '2026-12-04', 'en-GB'));
    });

    it('says whose task it is the same', () => {
        const cases = [task('x'), task('y', { assigneeIds: [] }), task('z', { assigneeIds: [], createdBy: 'other' }), task('w', { assigneeIds: ['other'] })];
        for (const c of cases) for (const me of ['me', null]) expect(text.isMyTask(c, me)).toBe(call(webFilters.isMyTask, c, me));
    });
});

describe('My tasks, as the web', () => {
    const facts = {
        pa: { myOpenTasks: ITEMS.filter((i) => i.project === A && i.task.status !== 'done').map((i) => i.task), myTasks: ITEMS.filter((i) => i.project === A).map((i) => i.task) },
        pb: { myOpenTasks: null },
    };

    it('collects the same tasks, with and without the finished ones', () => {
        for (const withDone of [false, true]) {
            expect(ids(myTasks.collectMyTasks([A, B], facts, withDone))).toEqual(ids(call(webMyTasks.collectMyTasks, [A, B], facts, withDone)));
        }
    });

    it('filters the same', () => {
        const filters: myTasks.MyTasksFilters[] = [
            myTasks.NO_MY_TASKS_FILTERS,
            { search: 'INVOICE', projectId: '', overdueOnly: false },
            { search: 'beta', projectId: '', overdueOnly: false },
            { search: '', projectId: 'pa', overdueOnly: true },
        ];
        for (const f of filters) expect(ids(myTasks.filterMyTasks(ITEMS, f, TODAY))).toEqual(ids(call(webMyTasks.filterMyTasks, ITEMS, f, TODAY)));
    });

    it('groups the same, by project and by due date', () => {
        for (const grouping of ['project', 'due'] as const) {
            const mine = myTasks.groupMyTasks(ITEMS, grouping, translate, TODAY);
            const web = call(webMyTasks.groupMyTasks, ITEMS, grouping, translate, TODAY) as myTasks.MyTasksGroup[];
            expect(mine.map((g) => [g.id, g.title, g.tone, ids(g.items)])).toEqual(web.map((g) => [g.id, g.title, g.tone, ids(g.items)]));
        }
    });
});

describe('My work, as the web', () => {
    it('lists the same tasks due this week', () => {
        expect(ids(myWork.tasksDueSoon(ITEMS, TODAY))).toEqual(ids(call(webMyWork.tasksDueSoon, ITEMS, TODAY)));
    });

    it('lists the same meetings of the next week', () => {
        const now = new Date(2026, 11, 4, 10, 0);
        const talk = [
            { title: 'Later', start: new Date(2026, 11, 8, 9, 0).toISOString(), talkToken: 'a' },
            { title: 'Begun', start: new Date(2026, 11, 4, 9, 0).toISOString() },
            { title: 'Away day', start: '2026-12-04' },
        ];
        const meet = [{ title: 'Soon', start: new Date(2026, 11, 4, 15, 0).toISOString(), eventId: 'e' }, { title: 'Too far', start: '2026-12-20' }, { title: 'No start' }];
        expect(myWork.meetingsNextWeek([talk, meet, null], now)).toEqual(call(webMyWork.meetingsNextWeek, [talk, meet, null], now));
    });
});
