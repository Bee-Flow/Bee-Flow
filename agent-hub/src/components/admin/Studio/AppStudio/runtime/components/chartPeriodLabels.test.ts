import { describe, expect, it } from 'vitest';
import { periodAxis, periodLabeler, periodTitler } from './chartPeriodLabels';

describe('chart period labels', () => {
    it('a month key reads as a month in the reader\'s language; one year carries its year once', () => {
        const label = periodLabeler(['2026-10', '2026-11', '2026-12'], 'nl-NL');
        expect(label('2026-10')).toBe('okt 2026');
        expect(label('2026-11')).toBe('nov');
        expect(label('2026-12')).toBe('dec');
        const twoYears = periodLabeler(['2025-12', '2026-01'], 'nl-NL');
        expect(twoYears('2026-01')).toBe('jan 2026');
    });

    it('a day key reads as a date; words and mixed axes stay as they are', () => {
        expect(periodLabeler(['2026-10-14', '2026-10-15T00:00:00.000Z'], 'en-GB')('2026-10-14')).toBe('14 Oct 2026');
        expect(periodLabeler(['2026-10-14', '2026-10-15T00:00:00.000Z'], 'en-GB')('2026-10-15T00:00:00.000Z')).toBe('15 Oct');
        expect(periodLabeler(['Won', 'Lost'], 'nl-NL')('Won')).toBe('Won');
        expect(periodLabeler(['2026-10', 'Other'], 'nl-NL')('2026-10')).toBe('2026-10');
        expect(periodLabeler([2026, 2027], 'nl-NL')(2026)).toBe('2026');
    });

    it('the tooltip names the whole period, by the same rule as the axis', () => {
        expect(periodTitler(['2026-10', '2026-11'], 'nl-NL')('2026-11')).toBe('nov 2026');
        expect(periodTitler(['Open', '2026-10'], 'nl-NL')('2026-10')).toBe('2026-10');
        expect(periodTitler(['Open'], 'nl-NL')('Open')).toBe('Open');
    });

    it('a quarter reads as its months, a week by the word the screen passes', () => {
        const label = periodLabeler(['2026-Q3', '2026-Q4'], 'nl-NL');
        expect(label('2026-Q3')).toMatch(/^jul.*sep.* 2026$/);
        expect(label('2026-Q4')).toMatch(/^okt.*dec\.?$/);
        const week = (n: number, year: number | null) => (year === null ? `Week ${n}` : `Week ${n}, ${year}`);
        expect(periodLabeler(['2026-W41', '2026-W42'], 'nl-NL', week)('2026-W42')).toBe('Week 42');
        expect(periodTitler(['2026-W41'], 'nl-NL', week)('2026-W41')).toBe('Week 41, 2026');
    });

    it('the axis shows every label that fits, the first and the last always', () => {
        const axis = periodAxis(periodLabeler(['2026-10', '2026-11'], 'nl-NL'));
        expect(axis.interval).toBe('preserveStartEnd');
        expect(axis.tickFormatter('2026-11')).toBe('nov');
    });
});
