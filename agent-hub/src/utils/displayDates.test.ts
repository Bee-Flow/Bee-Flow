import { describe, expect, it } from 'vitest';
import { listDate, longDate, shortDate } from './displayDates';

const NOW = new Date(2026, 11, 4, 12, 0);
const AT = new Date(2026, 10, 27, 15, 19);

describe('displayDates', () => {
    it('writes a list date as day, short month, comma, time', () => {
        expect(listDate(AT, 'nl', { now: NOW })).toBe('27 nov, 15:19');
        expect(listDate(AT, 'en', { now: NOW })).toBe('27 Nov, 15:19');
    });

    it('adds the year only for another year, or when asked', () => {
        expect(shortDate(AT, 'nl', { now: NOW })).toBe('27 nov');
        expect(shortDate(AT, 'nl', { now: new Date(2027, 0, 2) })).toBe('27 nov 2026');
        expect(shortDate(AT, 'nl', { year: 'always', now: NOW })).toBe('27 nov 2026');
    });

    it('writes the long date out, with the weekday and the time', () => {
        expect(longDate(AT, 'nl')).toBe('vrijdag 27 november 2026 om 15:19');
    });

    it('gives nothing for what is not a date', () => {
        expect(listDate('nonsense', 'nl')).toBe('');
        expect(shortDate(undefined, 'nl')).toBe('');
        expect(longDate(null, 'nl')).toBe('');
    });
});
