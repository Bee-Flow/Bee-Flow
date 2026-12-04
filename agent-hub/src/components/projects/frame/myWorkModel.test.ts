// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { MyTask } from './myTasksModel';
import { meetingsNextWeek, tasksDueSoon } from './myWorkModel';

const item = (id: string, dueDate: string | null, status = 'todo') => ({ task: { id, title: id, dueDate, status }, project: { id: 'p', name: 'P' } }) as unknown as MyTask;

describe('tasksDueSoon', () => {
    it('keeps late tasks and those due within a week, earliest first, and drops undated and finished ones', () => {
        const items = [item('far', '2026-12-20'), item('b', '2026-12-08'), item('late', '2026-11-30'), item('none', null), item('done', '2026-12-05', 'done'), item('edge', '2026-12-11')];
        expect(tasksDueSoon(items, '2026-12-04').map((i) => i.task.id)).toEqual(['late', 'b', 'edge']);
    });
});

describe('meetingsNextWeek', () => {
    const now = new Date(2026, 11, 4, 10, 0);
    it('lists meetings that have not begun and start within seven days, soonest first, across the sources', () => {
        const talk = [{ title: 'Later', start: new Date(2026, 11, 8, 9, 0).toISOString(), talkToken: 'a' }, { title: 'Begun', start: new Date(2026, 11, 4, 9, 0).toISOString() }];
        const teams = [{ title: 'Soon', start: new Date(2026, 11, 4, 15, 0).toISOString(), eventId: 'e' }, { title: 'Too far', start: new Date(2026, 11, 20, 9, 0).toISOString() }, { title: 'No start' }];
        expect(meetingsNextWeek([talk, teams, null], now).map((m) => m.title)).toEqual(['Soon', 'Later']);
    });

    it('keeps a whole-day meeting of today', () => {
        expect(meetingsNextWeek([[{ title: 'Away day', start: '2026-12-04' }]], now).map((m) => m.title)).toEqual(['Away day']);
    });
});
