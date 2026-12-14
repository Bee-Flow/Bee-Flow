// A task's Settings as data (./coworkTaskSettingsModel.ts): "Save and test" exactly when the steps must be made again,
// what a save of each row sends (its own fields, nothing else), and which start goes through PUT /start.
import { describe, expect, it } from 'vitest';
import { canSave, changeOf, clockProblem, draftOf, mustRebuild, otherZone, rowChanged, saveEffect, startChoiceOf } from './coworkTaskSettingsModel';
import type { CoworkItem } from '@/api/cowork.types';

const ITEM: CoworkItem = {
    id: 'w1', title: 'Weekly digest', prompt: 'Sum up the week.', isActive: true, repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00',
    nextRunAt: '2026-11-30T08:00:00.000Z', runCount: 3, agentId: null, enabledApps: ['outlook'],
};
const NOW = new Date('2026-11-24T10:00:00');

describe('coworkTaskSettingsModel', () => {
    it('keeps the anchor week and all selected days when changing a fortnightly task', () => {
        const draft = draftOf({ ...ITEM, timezone: 'Europe/Amsterdam', repeatInterval: 'biweekly',
            daysOfWeek: ['thu', 'mon'], nextRunAt: '2026-12-07T08:00:00Z' }, null, 'ai', NOW);
        expect(changeOf('when', { ...draft, time: '10:15' }, NOW)).toMatchObject({
            daysOfWeek: ['mon', 'thu'], repeatInterval: 'biweekly', timeOfDay: '10:15', nextRunAt: '2026-12-07T09:15:00.000Z',
        });
        expect(changeOf('when', { ...draft, days: ['thu'] }, NOW)?.nextRunAt).toBe('2026-12-10T08:00:00.000Z');
        expect(changeOf('when', { ...draft, days: [] }, NOW)).toBeNull();
        const past = { ...draft, date: '2026-11-23', days: ['thu'] };
        expect(clockProblem(past, NOW)).toBe('past');
        expect(changeOf('when', past, NOW)).toBeNull();
        expect(changeOf('when', { ...draft, repeat: 'daily' }, NOW)?.daysOfWeek).toBeNull();
    });

    it.each(['weekly', 'daily', 'weekdays'])('preserves a delayed %s start on a time-only edit', repeatInterval => {
        const later = draftOf({ ...ITEM, timezone: 'Europe/Amsterdam', repeatInterval,
            daysOfWeek: repeatInterval === 'weekly' ? ['mon'] : null, nextRunAt: '2027-01-18T08:00:00Z' }, null, 'ai', NOW);
        expect(later.deferred).toBe(true);
        expect(changeOf('when', { ...later, time: '10:15' }, NOW)?.nextRunAt).toBe('2027-01-18T09:15:00.000Z');
        expect(draftOf(ITEM, null, 'ai', NOW).deferred).toBeFalsy();
    });

    it('keeps legacy lists of weekdays when no repeat interval was stored', () => {
        const draft = draftOf({ ...ITEM, repeatInterval: null, daysOfWeek: ['tue', 'thu'] }, null, 'ai', NOW);
        expect(changeOf('when', draft, NOW)).toMatchObject({ repeatInterval: 'weekly', daysOfWeek: ['tue', 'thu'] });
    });

    it('checks a date on the task clock, including the missing and doubled hours in Amsterdam', () => {
        const item = { ...ITEM, timezone: 'Europe/Amsterdam', repeatInterval: null, daysOfWeek: null };
        const draft = { ...draftOf(item, null, 'ai', NOW), date: '2027-03-28' };
        expect(changeOf('when', { ...draft, time: '01:30' }, NOW)?.nextRunAt).toBe('2027-03-28T00:30:00.000Z');
        expect(clockProblem({ ...draft, time: '02:30' }, NOW)).toBe('invalid');
        expect(changeOf('when', { ...draft, date: '2027-10-31', time: '02:30' }, NOW)?.nextRunAt).toBe('2027-10-31T00:30:00.000Z');
        for (const patch of [{ time: '' }, { time: '25:01' }, { date: '' }, { date: '2027-02-29' }, { date: '2026-11-23' }, { time: '02:30' }]) {
            expect(changeOf('when', { ...draft, ...patch }, NOW)).toBeNull();
        }
    });

    it('asks to rebuild the steps of a task with fixed steps when its sentence, its start or its apps change, not for a new name or time', () => {
        const initial = draftOf(ITEM, null, 'steps', NOW);
        expect(mustRebuild({ ...initial, title: 'Monday digest', time: '07:30' }, initial)).toBe(false);
        expect(mustRebuild({ ...initial, prompt: 'Sum up the week, and the open invoices.' }, initial)).toBe(true);
        expect(mustRebuild({ ...initial, kind: 'webhook' }, initial)).toBe(true);
        expect(mustRebuild({ ...initial, apps: ['outlook', 'web-search'] }, initial)).toBe(true);
        expect(mustRebuild({ ...initial, apps: ['outlook'] }, initial)).toBe(false);
    });

    it('rebuilds when the task becomes fixed steps, never when it becomes the AI or an agent', () => {
        const initial = draftOf(ITEM, null, 'ai', NOW);
        expect(mustRebuild({ ...initial, mode: 'steps' }, initial)).toBe(true);
        expect(mustRebuild({ ...initial, mode: 'agent', agentId: 'ag1', prompt: 'Other' }, initial)).toBe(false);
        expect(mustRebuild({ ...initial, apps: [] }, initial)).toBe(false);
    });

    it('says what a save does to the steps: made again, taken off, kept, or nothing to say for a task without fixed steps', () => {
        const fixed = draftOf(ITEM, null, 'steps', NOW);
        expect(saveEffect({ ...fixed, prompt: 'Other' }, fixed)).toBe('rebuild');
        expect(saveEffect({ ...fixed, mode: 'ai' }, fixed)).toBe('drops_steps');
        expect(saveEffect({ ...fixed, mode: 'agent', agentId: 'ag1' }, fixed)).toBe('drops_steps');
        expect(saveEffect({ ...fixed, title: 'Monday digest' }, fixed)).toBe('keeps_steps');
        const byAi = draftOf(ITEM, null, 'ai', NOW);
        expect(saveEffect({ ...byAi, title: 'Monday digest' }, byAi)).toBe('plain');
        expect(saveEffect({ ...byAi, mode: 'steps' }, byAi)).toBe('rebuild');
    });

    it('sends only the fields of the row that is saved: a new name never moves the clock', () => {
        const initial = draftOf(ITEM, null, 'ai', NOW);
        expect(changeOf('what', { ...initial, title: ' Monday digest ', time: '07:30' }, NOW)).toEqual({ title: 'Monday digest', prompt: 'Sum up the week.' });
        expect(changeOf('uses', { ...initial, apps: ['outlook', 'web-search'] }, NOW)).toEqual({ agentId: null, enabledApps: ['outlook', 'web-search'] });
        expect(changeOf('uses', { ...initial, apps: null, mode: 'agent', agentId: 'ag1' }, NOW)).toEqual({ agentId: 'ag1' });
    });

    it('sends the clock for a schedule, the trigger for a mail, and nothing for a start on another event', () => {
        const initial = draftOf(ITEM, null, 'ai', NOW);
        const clock = changeOf('when', { ...initial, repeat: 'weekly', days: ['wed', 'mon'] }, NOW);
        expect(clock).toMatchObject({ triggerKind: 'schedule', repeatInterval: 'weekly', daysOfWeek: ['mon', 'wed'], timeOfDay: '09:00' });
        expect(clock).not.toHaveProperty('title');
        const byMail = { ...initial, kind: 'email', mode: 'steps' } as const;
        expect(changeOf('when', byMail, NOW)).toBeNull();
        const mail = { provider: 'msgraph', event: 'mail.new' } as const;
        expect(changeOf('when', { ...byMail, mail }, NOW)).toMatchObject({ triggerKind: 'app_event', trigger: mail });
        expect(canSave('when', { ...byMail, mail, mode: 'ai' })).toBe(false);
        expect(canSave('when', { ...byMail, mail: { ...mail, filter: { folder: ' ' } } })).toBe(false);
        expect(canSave('when', { ...byMail, mail: { ...mail, filter: { mailbox: 'bad@' } } })).toBe(false);
        expect(changeOf('when', { ...initial, kind: 'row', tableId: 't1' }, NOW)).toBeNull();
    });

    it('saves a start on an event through PUT /start only when it is new or points elsewhere', () => {
        const initial = draftOf(ITEM, { kind: 'row', after: null, datatableId: 't1', inFolder: null, hasAddress: false }, 'ai', NOW);
        expect(initial.kind).toBe('row');
        expect(startChoiceOf(initial, initial)).toBeNull();
        expect(startChoiceOf({ ...initial, tableId: 't2' }, initial)).toEqual({ kind: 'row', datatableId: 't2' });
        expect(startChoiceOf({ ...initial, kind: 'webhook' }, initial)).toEqual({ kind: 'webhook' });
        expect(startChoiceOf({ ...initial, kind: 'schedule' }, initial)).toEqual({ kind: 'schedule' });
    });

    it('knows which row has something to save, and what each row needs first', () => {
        const initial = draftOf(ITEM, null, 'ai', NOW);
        expect([rowChanged('what', initial, initial), rowChanged('when', initial, initial), rowChanged('uses', initial, initial)]).toEqual([false, false, false]);
        const renamed = { ...initial, title: 'Monday digest' };
        expect([rowChanged('what', renamed, initial), rowChanged('when', renamed, initial)]).toEqual([true, false]);
        expect(rowChanged('what', { ...initial, title: 'Weekly digest  ' }, initial)).toBe(false);
        expect(rowChanged('uses', { ...initial, apps: [] }, initial)).toBe(true);
        expect(canSave('what', { ...initial, prompt: '  ' })).toBe(false);
        expect(canSave('when', { ...initial, kind: 'file', folder: 'Invoices' })).toBe(false);
        expect(canSave('when', { ...initial, kind: 'file', folder: '/Invoices' })).toBe(true);
        expect(canSave('when', { ...initial, repeat: 'weekly', days: [] })).toBe(false);
        expect(canSave('uses', { ...initial, mode: 'agent', agentId: '' })).toBe(false);
    });

    describe('a task on another time zone than the browser', () => {
        // Tokyo has no summer time, and no test machine runs on it.
        const TOKYO: CoworkItem = { ...ITEM, timezone: 'Asia/Tokyo', timeOfDay: null, nextRunAt: '2026-11-30T00:00:00.000Z' };

        it('shows its date and time on its own clock, and names that zone', () => {
            const draft = draftOf(TOKYO, null, 'ai', NOW);
            expect(draft).toMatchObject({ zone: 'Asia/Tokyo', date: '2026-11-30', time: '09:00', days: ['mon'] });
            expect(otherZone(draft)).toBe('Asia/Tokyo');
        });

        it('saves what was chosen on that clock, in that zone', () => {
            const draft = draftOf(TOKYO, null, 'ai', NOW);
            expect(changeOf('when', { ...draft, repeat: '', date: '2026-12-01', time: '09:00' }, NOW))
                .toMatchObject({ timezone: 'Asia/Tokyo', timeOfDay: '09:00', nextRunAt: '2026-12-01T00:00:00.000Z' });
            expect(changeOf('when', { ...draft, repeat: 'weekly', days: ['mon'], time: '09:00' }, NOW))
                .toMatchObject({ timezone: 'Asia/Tokyo', nextRunAt: '2026-11-30T00:00:00.000Z' });
            expect(changeOf('when', { ...draft, repeat: 'daily', time: '08:00' }, new Date('2026-11-24T00:00:00.000Z')))
                .toMatchObject({ nextRunAt: '2026-11-24T23:00:00.000Z' });
        });

        it('an unknown zone falls back on the browser\'s, which is not named', () => {
            const draft = draftOf({ ...TOKYO, timezone: 'Nowhere/Atlantis' }, null, 'ai', NOW);
            expect(draft.zone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
            expect(otherZone(draft)).toBeNull();
        });
    });
});
