import { describe, expect, it } from 'vitest';
import { calendarWeeks, dayLabel, monthOf, monthTitle, shiftMonth, weekdayNames } from './dateCalendar';

describe('the month a date picker shows', () => {
    it('runs from Monday to Sunday, filled with the days of the months around it', () => {
        // December 2026 starts on a Tuesday.
        const weeks = calendarWeeks(2026, 11);
        expect(weeks[0].map(d => d.key)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
        expect(weeks[0][0].inMonth).toBe(false);
        expect(weeks.every(w => w.length === 7)).toBe(true);
        expect(weeks.at(-1)?.at(-1)?.key).toBe('2027-01-03');
    });

    it('names the month and the weekdays in the interface language, Monday first', () => {
        expect(monthTitle(2026, 11, 'nl')).toBe('december 2026');
        expect(weekdayNames('nl').map(d => d.short)).toEqual(['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo']);
        expect(weekdayNames('en')[0].long).toBe('Monday');
        expect(dayLabel('2026-12-04', 'nl')).toBe('vrijdag 4 december 2026');
    });

    it('opens on the month of the date, and steps across a year', () => {
        expect(monthOf('2026-12-31')).toEqual({ year: 2026, month: 11 });
        expect(shiftMonth({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
        expect(shiftMonth({ year: 2027, month: 0 }, -1)).toEqual({ year: 2026, month: 11 });
    });
});
