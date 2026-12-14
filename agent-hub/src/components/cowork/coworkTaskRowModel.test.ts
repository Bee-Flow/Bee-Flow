// The right-hand line of a row of "Your assignments" (./coworkTaskRowModel.ts): what comes next, in the status's words.
import { describe, expect, it } from 'vitest';
import { midSentence, momentInSentence, momentWords } from './coworkFormat';
import { lastLine, nextLine } from './coworkTaskRowModel';

const NOW = new Date(2026, 10, 24, 10, 0);
const t = (_key: string | undefined, fallback?: unknown, params?: unknown) => {
    let text = String(fallback);
    for (const [k, v] of Object.entries((params ?? {}) as Record<string, unknown>)) text = text.replace(`{${k}}`, String(v));
    return text;
};
const at = (d: number, h: number) => new Date(2026, 10, d, h, 0).toISOString();

describe('nextLine', () => {
    it('never presents a passed schedule as a successful run', () => {
        const item = { isActive: true, repeatInterval: 'daily', nextRunAt: new Date(NOW.getTime() - 3_000).toISOString() };
        expect(nextLine(item, 'scheduled', t, 'en', NOW)).toBe('Start time reached');
        expect(nextLine({ ...item, nextRunAt: at(24, 9) }, 'scheduled', t, 'en', NOW)).toContain('Check the assignment');
        expect(nextLine({ ...item, isActive: false }, 'paused', t, 'en', NOW)).toBe('');
    });

    it('labels the last and next moments on the same clock when the reader travels', () => {
        const item = { isActive: true, timezone: 'Pacific/Kiritimati', lastRunAt: '2026-11-22T18:15:00Z', nextRunAt: '2026-11-29T18:15:00Z' };
        expect(lastLine(item, t, 'en-GB', NOW)).toContain('08:15 (Pacific/Kiritimati)');
        expect(nextLine(item, 'scheduled', t, 'en-GB', NOW)).toContain('08:15 (Pacific/Kiritimati)');
    });

    it('the next start, today, tomorrow or on a day', () => {
        expect(nextLine({ isActive: true, nextRunAt: at(24, 17), repeatInterval: 'daily' }, 'done', t, 'en-GB', NOW)).toBe('Next: Today, 17:00');
        expect(nextLine({ isActive: true, nextRunAt: at(25, 9), repeatInterval: 'daily' }, 'scheduled', t, 'en-GB', NOW)).toBe('Next: Tomorrow, 09:00');
        expect(nextLine({ isActive: true, nextRunAt: at(30, 9), repeatInterval: 'weekly' }, 'done', t, 'en-GB', NOW)).toMatch(/^Next: Mon.* 30 Nov, 09:00$/);
        // The 24-hour clock of the schedules, also where the reader's language would write 04:00 PM.
        expect(nextLine({ isActive: true, nextRunAt: at(24, 16), repeatInterval: 'daily' }, 'done', t, 'en-US', NOW)).toBe('Next: Today, 16:00');
    });

    it('in the status\'s words: now while it runs or tests, nothing while paused', () => {
        const item = { isActive: true, nextRunAt: at(25, 9), repeatInterval: 'daily' };
        expect(nextLine(item, 'running', t, 'en-GB', NOW)).toBe('Now');
        expect(nextLine(item, 'testing', t, 'en-GB', NOW)).toBe('Now');
        expect(nextLine({ ...item, isActive: false }, 'paused', t, 'en-GB', NOW)).toBe('');
    });

    it('one whose last run failed still runs at its next moment; with anything else wrong no next run is promised', () => {
        const item = { isActive: true, nextRunAt: at(25, 9), repeatInterval: 'daily' };
        expect(nextLine({ ...item, lastStatus: 'error' }, 'failed', t, 'en-GB', NOW)).toBe('Next: Tomorrow, 09:00');
        expect(nextLine({ ...item, lastStatus: 'success' }, 'failed', t, 'en-GB', NOW)).toBe('');
        expect(nextLine({ ...item, lastStatus: 'needs_reauth' }, 'failed', t, 'en-GB', NOW)).toBe('');
    });

    it('nor of one that waits for its steps: nothing runs until they are approved or its owner chose Bee', () => {
        const waits = { steps: 'wanted' as const, cause: null, since: null, sendsTo: null, askFirst: null, canUndo: false };
        const item = { isActive: true, nextRunAt: at(25, 9), repeatInterval: 'daily', setup: waits, planId: null };
        // The status beside it says that it needs its owner; the line does not say it again.
        expect(nextLine(item, 'needs', t, 'en-GB', NOW)).toBe('');
        expect(nextLine({ ...item, setup: { ...waits, steps: 'failed' as const, cause: 'timeout' as const } }, 'needs', t, 'en-GB', NOW)).toBe('');
        expect(nextLine({ ...item, planId: 'plan-1' }, 'scheduled', t, 'en-GB', NOW)).toBe('Next: Tomorrow, 09:00');
        expect(nextLine({ ...item, setup: { ...waits, steps: 'ai' as const } }, 'scheduled', t, 'en-GB', NOW)).toBe('Next: Tomorrow, 09:00');
        // A question that does not hold the task back (a message to send, a review) keeps its next run.
        expect(nextLine({ isActive: true, nextRunAt: at(25, 9), repeatInterval: 'daily' }, 'needs', t, 'en-GB', NOW)).toBe('Next: Tomorrow, 09:00');
    });

    it('an event start waits for it; a finished one-off ran once', () => {
        expect(nextLine({ isActive: true, triggerKind: 'app_event', trigger: { provider: 'gmail', event: 'mail.new' } }, 'done', t, 'en-GB', NOW)).toBe('Waits for a new mail');
        expect(nextLine({ isActive: true, triggerKind: 'after_cowork' }, 'scheduled', t, 'en-GB', NOW)).toBe('Waits for the other assignment');
        expect(nextLine({ isActive: false, nextRunAt: null, repeatInterval: null }, 'done', t, 'en-GB', NOW)).toBe('Ran once');
        expect(nextLine({ isActive: true, nextRunAt: null, repeatInterval: null }, 'scheduled', t, 'en-GB', NOW)).toBe('');
    });

    it('in a sentence only a day word gets its small letter: a weekday is a name, and Dutch keeps its accent', () => {
        expect(momentInSentence(new Date(2026, 10, 24, 6, 30), t, 'en-GB', NOW)).toBe('today, 06:30');
        expect(momentInSentence(new Date(2026, 11, 1, 6, 30), t, 'en-GB', NOW)).toBe('Tue 1 Dec, 06:30');
        expect(midSentence('Every Monday 09:00')).toBe('every Monday 09:00');
        expect(midSentence('E\u00e9n keer, vandaag')).toBe('\u00e9\u00e9n keer, vandaag');
    });

    it('momentWords keeps to the reader\'s clock', () => {
        expect(momentWords(new Date(2026, 10, 24, 6, 30), t, 'en-GB', NOW)).toBe('Today, 06:30');
    });
});
