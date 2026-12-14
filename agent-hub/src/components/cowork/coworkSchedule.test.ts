// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
    resolveWhen, advanceByRepeat, describeMoment, describeSchedule,
    buildCoworkPayload, titleFromBrief, toDateInput, toTimeInput, repeatLabel, cadenceLine, approveLabel, nextRunLine,
} from './coworkSchedule';

import { malformed } from '@/test/mocks';
import type { TranslateFn } from '../../hooks/useTranslation';

// Fixed reference point: Wednesday 12 Aug 2026, 14:30 local.
const NOW = new Date(2026, 7, 12, 14, 30, 0);

describe('resolveWhen', () => {
    it('returns the current moment for "now"', () => {
        expect(resolveWhen('now', { now: NOW }).getTime()).toBe(NOW.getTime());
    });

    it('adds an hour for "in_1h"', () => {
        expect(resolveWhen('in_1h', { now: NOW }).getTime()).toBe(NOW.getTime() + 3600_000);
    });

    it('puts "tonight" at 18:00 the same day when it has not passed', () => {
        const d = resolveWhen('tonight', { now: NOW });
        expect(d.getDate()).toBe(12);
        expect(d.getHours()).toBe(18);
        expect(d.getMinutes()).toBe(0);
    });

    it('rolls "tonight" to the next day once 18:00 has passed', () => {
        const late = new Date(2026, 7, 12, 21, 0, 0);
        const d = resolveWhen('tonight', { now: late });
        expect(d.getDate()).toBe(13);
        expect(d.getHours()).toBe(18);
    });

    it('puts "tomorrow" at 09:00 the next day', () => {
        const d = resolveWhen('tomorrow', { now: NOW });
        expect(d.getDate()).toBe(13);
        expect(d.getHours()).toBe(9);
    });

    it('lands "next_week" on the coming Monday at 09:00', () => {
        const d = resolveWhen('next_week', { now: NOW });
        expect(d.getDay()).toBe(1);
        expect(d.getDate()).toBe(17);
        expect(d.getHours()).toBe(9);
    });

    it('never returns "today" for next_week when today IS Monday', () => {
        const monday = new Date(2026, 7, 17, 8, 0, 0);
        const d = resolveWhen('next_week', { now: monday });
        expect(d.getDate()).toBe(24);
    });

    it('resolves a custom date+time, and null while either half is missing', () => {
        expect(resolveWhen('custom', { now: NOW, date: '2026-09-01', time: '07:15' })!.getHours()).toBe(7);
        expect(resolveWhen('custom', { now: NOW, date: '2026-09-01', time: '' })).toBeNull();
        expect(resolveWhen('custom', { now: NOW, date: '', time: '07:15' })).toBeNull();
    });
});

describe('advanceByRepeat', () => {
    it('keeps the selected weekdays together on a fortnightly schedule', () => {
        const monday = new Date(2026, 11, 7, 9);
        const friday = new Date(2026, 11, 11, 9);
        const later = new Date(2026, 11, 21, 9);
        expect(advanceByRepeat(monday, 'biweekly', ['mon'])).toEqual(later);
        expect(advanceByRepeat(monday, 'biweekly', ['mon', 'fri'])).toEqual(friday);
        expect(advanceByRepeat(friday, 'biweekly', ['mon', 'fri'])).toEqual(later);
    });

    it('advances the calendar intervals', () => {
        expect(advanceByRepeat(NOW, 'daily')!.getDate()).toBe(13);
        expect(advanceByRepeat(NOW, 'weekly')!.getDate()).toBe(19);
        expect(advanceByRepeat(NOW, 'biweekly')!.getDate()).toBe(26);
        expect(advanceByRepeat(NOW, 'monthly')!.getMonth()).toBe(8);
        expect(advanceByRepeat(NOW, 'quarterly')!.getMonth()).toBe(10);
    });

    it('skips the weekend for "weekdays"', () => {
        const friday = new Date(2026, 7, 14, 9, 0, 0);
        expect(advanceByRepeat(friday, 'weekdays')!.getDay()).toBe(1);
    });

    it('returns null when there is no repeat', () => {
        expect(advanceByRepeat(NOW, '')).toBeNull();
        expect(advanceByRepeat(NOW, null)).toBeNull();
    });
});

describe('describeMoment / describeSchedule', () => {
    it('says Today / Tomorrow for near dates', () => {
        expect(describeMoment(new Date(2026, 7, 12, 18, 0), { now: NOW })).toMatch(/^Today at/);
        expect(describeMoment(new Date(2026, 7, 13, 9, 0), { now: NOW })).toMatch(/^Tomorrow at/);
    });

    it('summarises a one-off run-now as "Now"', () => {
        expect(describeSchedule({ presetId: 'now', repeatInterval: '' }, { now: NOW })).toBe('Now');
    });

    it('summarises a repeating run-now with its cadence', () => {
        expect(describeSchedule({ presetId: 'now', repeatInterval: 'weekly' }, { now: NOW }))
            .toBe('Now, then every week');
    });

    it('asks for a moment when a custom schedule is unresolved', () => {
        expect(describeSchedule({ presetId: 'custom', runAt: null, repeatInterval: '' }, { now: NOW }))
            .toBe('Pick a moment');
    });
    it('speaks the reader\'s language when it is given t', () => {
        const nl: Record<string, string> = {
            'cowork.when.moment_today': 'Vandaag om {time}', 'cowork.when.moment_tomorrow': 'Morgen om {time}',
            'cowork.when.summary_now_then': 'Nu, daarna {repeat}', 'cowork.when.summary_repeat': '{moment}, {repeat}',
            'cowork.when.chip_now': 'Nu', 'cowork.repeat.weekly': 'Elke week', 'cowork.repeat.daily': 'Elke dag',
        };
        const t = ((key: string, fallback?: unknown, params?: Record<string, string> | null) => {
            let out = nl[key] ?? String(fallback ?? key);
            for (const [k, v] of Object.entries(params ?? {})) out = out.replace(`{${k}}`, v);
            return out;
        }) as TranslateFn;
        expect(describeMoment(new Date(2026, 7, 12, 18, 0), { now: NOW, t })).toMatch(/^Vandaag om 18:00$/);
        expect(describeSchedule({ presetId: 'now', repeatInterval: '' }, { now: NOW, t })).toBe('Nu');
        expect(describeSchedule({ presetId: 'now', repeatInterval: 'weekly' }, { now: NOW, t })).toBe('Nu, daarna elke week');
        expect(describeSchedule({ presetId: 'custom', runAt: new Date(2026, 7, 13, 9, 0), repeatInterval: 'daily' }, { now: NOW, t }))
            .toBe('Morgen om 09:00, elke dag');
    });
});

describe('buildCoworkPayload', () => {
    const base = { title: 'Weekly digest', prompt: 'Summarise the week', repeatInterval: '', agentId: '' };

    it('flags startNow and schedules at "now" for a one-off', () => {
        const p = buildCoworkPayload({ ...base, presetId: 'now' }, { now: NOW, timezone: 'Europe/Amsterdam' });
        expect(p!.startNow).toBe(true);
        expect(new Date(p!.nextRunAt).getTime()).toBe(NOW.getTime());
        expect(p!.repeatInterval).toBeNull();
        expect(p!.timezone).toBe('Europe/Amsterdam');
    });

    it('points a repeating run-now at the NEXT occurrence so the series does not double-fire', () => {
        const p = buildCoworkPayload({ ...base, presetId: 'now', repeatInterval: 'weekly' }, { now: NOW });
        expect(p!.startNow).toBe(true);
        expect(new Date(p!.nextRunAt).getTime()).toBe(NOW.getTime() + 7 * 24 * 3600_000);
    });

    it('points a days-only run-now at the next permitted weekday, not at "now"', () => {
        // "Every Monday": no interval, but the server keeps it on the
        // scheduler, so a nextRunAt of "now" would run it twice.
        const p = buildCoworkPayload({ ...base, presetId: 'now', daysOfWeek: ['mon'] }, { now: NOW });
        expect(p!.startNow).toBe(true);
        const next = new Date(p!.nextRunAt);
        expect(next.getDay()).toBe(1);
        expect(next.getDate()).toBe(17); // Monday after Wednesday 12 Aug
        expect(next.getHours()).toBe(14);
    });

    it('lets the weekdays decide the next run of a repeating run-now, as the server does', () => {
        const p = buildCoworkPayload({ ...base, presetId: 'now', repeatInterval: 'weekly', daysOfWeek: ['fri', 'mon'] }, { now: NOW });
        const next = new Date(p!.nextRunAt);
        expect(next.getDay()).toBe(5);
        expect(next.getDate()).toBe(14); // Friday of the same week, not 7 days on
    });

    it('omits startNow for a scheduled item', () => {
        const p = buildCoworkPayload({ ...base, presetId: 'tomorrow' }, { now: NOW });
        expect(p!.startNow).toBeUndefined();
        expect(new Date(p!.nextRunAt).getHours()).toBe(9);
    });

    it('only sends agentId when one is picked', () => {
        expect(buildCoworkPayload({ ...base, presetId: 'now' }, { now: NOW })!.agentId).toBeUndefined();
        expect(buildCoworkPayload({ ...base, presetId: 'now', agentId: 'a1' }, { now: NOW })!.agentId).toBe('a1');
    });

    it('returns null when the schedule is not resolvable yet', () => {
        expect(buildCoworkPayload({ ...base, presetId: 'custom', date: '', time: '' }, { now: NOW })).toBeNull();
    });
});

describe('titleFromBrief', () => {
    it('uses the first non-empty line', () => {
        expect(titleFromBrief('\n\nSend the weekly digest\nwith links')).toBe('Send the weekly digest');
    });

    it('strips list/markdown noise', () => {
        expect(titleFromBrief('- Send the digest')).toBe('Send the digest');
        expect(titleFromBrief('## Send the digest')).toBe('Send the digest');
    });

    it('truncates on a word boundary', () => {
        const t = titleFromBrief('a'.repeat(10) + ' ' + 'b'.repeat(80), { maxLength: 30 });
        expect(t.length).toBeLessThanOrEqual(31);
        expect(t.endsWith('…')).toBe(true);
    });

    it('falls back rather than producing an empty title', () => {
        expect(titleFromBrief('   ')).toBe('Untitled cowork');
        expect(titleFromBrief('###')).toBe('Untitled cowork');
    });
});

describe('input formatters', () => {
    it('emits the shapes <input type="date"|"time"> expect', () => {
        expect(toDateInput(NOW)).toBe('2026-08-12');
        expect(toTimeInput(NOW)).toBe('14:30');
    });
});

describe('repeatLabel', () => {
    // Called from CoworkRow, CoworkDetail and CoworkOptionsBar, and given a
    // second parameter by CW-01 — and until now by nothing at all in any test.
    // The interesting case is the one the doc comment itself names: an
    // interval this list does not know.

    it('names each interval it knows', () => {
        expect(repeatLabel('weekly')).toBe('Every week');
        expect(repeatLabel('weekdays')).toBe('Every weekday');
        expect(repeatLabel('')).toBe('Once');
        expect(repeatLabel(null)).toBe('Once');
    });

    it('echoes an interval it does not know, rather than calling it "Once"', () => {
        // The value comes from the server. Folding an unknown one onto the
        // first option would tell the reader this work runs once when it does
        // not — the schedule would be misdescribed, silently.
        expect(repeatLabel('fortnightly')).toBe('fortnightly');
        expect(repeatLabel('every-third-tuesday')).toBe('every-third-tuesday');
    });

    it('translates through the key when it is handed a translator', () => {
        const t = (key: string, english: string) => `«${key}»:${english}`;
        expect(repeatLabel('weekly', t)).toBe('«cowork.repeat.weekly»:Every week');
        // The 'Once' option's VALUE is the empty string, not the word 'once'.
        expect(repeatLabel('', t)).toBe('«cowork.repeat.once»:Once');
    });

    it('keeps working for the callers that pass no translator', () => {
        // CoworkRow.jsx and CoworkDetail.jsx call it with one argument.
        expect(repeatLabel('daily', undefined)).toBe('Every day');
        expect(repeatLabel('daily', null)).toBe('Every day');
        expect(repeatLabel('daily', malformed<Parameters<typeof repeatLabel>[1]>('not a function'))).toBe('Every day');
    });

    it('does not translate an unknown value — that is data, not copy', () => {
        const t = (key: string, english: string) => `«${key}»:${english}`;
        expect(repeatLabel('fortnightly', t)).toBe('fortnightly');
    });
});

describe('cadenceLine', () => {
    // English with its parameters filled in, as the real translator does for a key it has no text for.
    const say = ((_key: string, english: string, params: Record<string, string> = {}) => english.replace(/\{(\w+)\}/g, (_m, name: string) => params[name] ?? '')) as unknown as Parameters<typeof cadenceLine>[1];
    const long = (d: Date) => new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(d);
    const short = (d: Date) => new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(d);
    const TUESDAY = new Date(2024, 0, 9, 12);
    const THURSDAY = new Date(2024, 0, 11, 12);

    it('uses the assignment’s own weekday across midnight and Monday-first ordering for multiple days', () => {
        const start = { repeatInterval: 'biweekly', nextRunAt: '2027-01-03T22:30:00Z' };
        expect(cadenceLine({ ...start, timezone: 'Asia/Tokyo' }, say, 'en')).toBe('Every 2 weeks on Monday');
        expect(cadenceLine({ ...start, timezone: 'America/New_York' }, say, 'en')).toBe('Every 2 weeks on Sunday');
        expect(cadenceLine({ ...start, daysOfWeek: ['sun', 'mon'] }, say, 'nl')).toBe('Every 2 weeks on maandag en zondag');
    });

    it('names the day of a weekly schedule, from the next run when it keeps no list of days', () => {
        expect(cadenceLine({ repeatInterval: 'weekly', timeOfDay: '06:30', nextRunAt: new Date(2024, 0, 9, 6, 30).toISOString() }, say)).toBe(`Every ${long(TUESDAY)} 06:30`);
        expect(cadenceLine({ repeatInterval: 'biweekly', nextRunAt: new Date(2024, 0, 9, 6, 30).toISOString() }, say)).toBe(`Every 2 weeks on ${long(TUESDAY)}`);
    });

    it('lists several days by their full names, in week order, in one notation with a single day', () => {
        expect(cadenceLine({ repeatInterval: 'weekly', daysOfWeek: ['thu', 'tue'], timeOfDay: '06:30' }, say)).toBe(`Every ${new Intl.ListFormat().format([long(TUESDAY), long(THURSDAY)])} 06:30`);
        expect(cadenceLine({ repeatInterval: null, daysOfWeek: ['tue'], timeOfDay: '07:00' }, say)).toBe(`Every ${long(TUESDAY)} 07:00`);
    });

    it('keeps the interval word where no day applies', () => {
        expect(cadenceLine({ repeatInterval: 'weekdays', timeOfDay: '08:00' }, say)).toBe('Every weekday 08:00');
        expect(cadenceLine({ repeatInterval: 'weekly' }, say)).toBe('Every week');
    });
});

describe('approveLabel / nextRunLine: what approving sets going, and when it runs next', () => {
    const t = (_key: string, fallback?: string, vars?: Record<string, unknown>) => (fallback ?? '').replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ''));
    const later = new Date(NOW.getTime() + 2 * 86_400_000).toISOString();

    it('a repeating task says its rhythm on the button', () => {
        expect(approveLabel({ repeatInterval: 'weekdays', timeOfDay: '09:00', daysOfWeek: null, nextRunAt: later, timezone: 'Europe/Amsterdam', triggerKind: 'schedule' }, t, 'en', { now: NOW }))
            .toBe('Approve and run every weekday 09:00');
    });

    it('a task planned once says the moment; one started by an event or with nothing planned says only Approve', () => {
        expect(approveLabel({ repeatInterval: null, nextRunAt: later, timezone: 'Europe/Amsterdam' }, t, 'en', { now: NOW })).toMatch(/^Approve and run .+\d\d:\d\d( \(Europe\/Amsterdam\))?$/);
        expect(approveLabel({ repeatInterval: null, nextRunAt: later, triggerKind: 'app_event' }, t, 'en', { now: NOW })).toBe('Approve');
        expect(approveLabel({ repeatInterval: null, nextRunAt: null }, t, 'en', { now: NOW })).toBe('Approve');
        expect(approveLabel(null, t, 'en')).toBe('Approve');
    });

    it('one its owner paused stays paused: only Approve', () => {
        const weekdays = { repeatInterval: 'weekdays', timeOfDay: '09:00', nextRunAt: later, isActive: false };
        expect(approveLabel({ ...weekdays, inactiveReason: 'owner' }, t, 'en', { now: NOW })).toBe('Approve');
        expect(approveLabel({ ...weekdays, inactiveReason: 'review' }, t, 'en', { now: NOW })).toBe('Approve and run every weekday 09:00');
    });

    it('a day word is written small inside the button', () => {
        const tomorrow = new Date(NOW.getTime() + 86_400_000).toISOString();
        expect(approveLabel({ repeatInterval: null, nextRunAt: tomorrow }, t, 'en', { now: NOW })).toMatch(/^Approve and run tomorrow, \d\d:\d\d$/);
    });

    it('shows the year of a deferred start in the reader’s time zone and on a different clock', () => {
        const nextRunAt = '2099-01-23T09:05:00Z';
        for (const timezone of [undefined, 'Europe/Amsterdam', 'Asia/Tokyo']) {
            expect(nextRunLine({ nextRunAt, timezone }, t, 'nl', { now: NOW })).toContain('2099');
        }
    });

    it('names the next run on a 24-hour clock, with its time zone where that is not the zone of the reader, and nothing for a moment that passed', () => {
        const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const other = own === 'Asia/Tokyo' ? 'Europe/Amsterdam' : 'Asia/Tokyo';
        expect(nextRunLine({ nextRunAt: later, timezone: own }, t, 'en', { now: NOW })).toMatch(/, \d\d:\d\d$/);
        expect(nextRunLine({ nextRunAt: later, timezone: other }, t, 'en', { now: NOW })).toMatch(new RegExp(`\\(${other}\\)$`));
        expect(nextRunLine({ nextRunAt: new Date(NOW.getTime() - 1000).toISOString(), timezone: 'UTC' }, t, 'en', { now: NOW })).toBeNull();
        expect(nextRunLine({ nextRunAt: later, timezone: 'Not/AZone' }, t, 'en', { now: NOW })).toBeTruthy();
    });
});
