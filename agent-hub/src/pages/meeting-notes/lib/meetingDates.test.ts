import { describe, expect, it } from 'vitest';
import { meetingDate } from './meetingDates';

describe('meetingDate', () => {
    it('writes English the British way: day, month, year, not "Nov 27, 2026"', () => {
        expect(meetingDate('2026-11-27T12:35:00Z', 'en', 'always')).toBe('27 Nov 2026');
    });

    it('keeps another language in its own order', () => {
        expect(meetingDate('2026-11-27T12:35:00Z', 'nl', 'always')).toBe('27 nov 2026');
    });

    it('leaves the year out of a date in this year', () => {
        const now = new Date();
        const iso = new Date(Date.UTC(now.getUTCFullYear(), 10, 27, 12)).toISOString();
        expect(meetingDate(iso, 'en')).toBe('27 Nov');
    });
});
