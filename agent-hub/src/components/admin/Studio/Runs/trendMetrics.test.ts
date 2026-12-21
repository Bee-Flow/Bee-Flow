import { describe, expect, it } from 'vitest';
import type { AutomationTrend, TrendPeriod } from '@/api/queries/automation/trends';
import { orderedRows, previousEnd, recentDays, totals, validWindow } from './trendMetrics';

const period = (averageMs: number | null, count = 1): TrendPeriod => ({
    total: count, completed: count, failed: 0, partial: 0, waitingForPeople: 0, waitingForEvent: 0,
    timed: averageMs == null ? 0 : count, averageMs, queueP95Ms: null, failureStepId: null, failureStepCount: 0,
});

const row = (title: string, current: TrendPeriod | null, previous: TrendPeriod | null): AutomationTrend => ({
    automationId: title, title, kind: 'automation', current, previous, queued: 0, oldestQueuedAt: null,
});

describe('run trend comparison', () => {
    it('weights the duration by measured runs and ranks increases independently of volume', () => {
        const rows = [
            row('many', period(1000, 3), period(500)), row('slow', period(5000), period(1000)),
            row('unknown', period(null), null), row('new', period(8000), null),
        ];
        expect(totals(rows, 'current')).toMatchObject({ timed: 5, average: 3200 });
        expect(orderedRows(rows, 'slower').map(r => r.title)).toEqual(['slow', 'many', 'new', 'unknown']);
        expect(totals([], 'previous')).toMatchObject({ average: null, rate: null });
    });

    it('uses inclusive UTC days, a previous period across a year boundary and the same 90-day limit as the API', () => {
        const now = Date.parse('2026-01-07T04:30:00Z');
        const dates = recentDays(7, now);
        expect(dates).toEqual({ from: '2026-01-01', through: '2026-01-07' });
        expect(previousEnd(dates.from)).toBe('2025-12-31');
        expect(validWindow({ ...recentDays(90, now), mode: 'live' }, now)).toBe(true);
        expect(validWindow({ ...recentDays(91, now), mode: 'live' }, now)).toBe(false);
        expect(validWindow({ ...dates, through: '2026-01-08', mode: 'tests' }, now)).toBe(false);
    });
});
