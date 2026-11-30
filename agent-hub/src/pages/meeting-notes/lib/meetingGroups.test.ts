import { describe, expect, it } from 'vitest';
import { groupByDate, groupKeyOf } from './meetingGroups';

const t = (_key: string | undefined, fallback?: unknown) => String(fallback ?? '');
const now = new Date(2026, 10, 28, 10, 0); // Saturday 28 November 2026, 10:00 local

describe('the date groups of the Meetings list', () => {
    it('puts a meeting under Today, Yesterday, Earlier this week or its month', () => {
        expect(groupKeyOf(new Date(2026, 10, 28, 8).toISOString(), now)).toBe('today');
        expect(groupKeyOf(new Date(2026, 10, 27, 23).toISOString(), now)).toBe('yesterday');
        expect(groupKeyOf(new Date(2026, 10, 22, 9).toISOString(), now)).toBe('week');
        expect(groupKeyOf(new Date(2026, 10, 21, 9).toISOString(), now)).toBe('month:2026-11');
        expect(groupKeyOf('not a date', now)).toBe('undated');
    });

    it('keeps the list order and names each group once', () => {
        const items = [
            { id: 'a', createdAt: new Date(2026, 10, 28, 9).toISOString() },
            { id: 'b', createdAt: new Date(2026, 10, 27, 9).toISOString() },
            { id: 'c', createdAt: new Date(2026, 9, 3, 9).toISOString() },
            { id: 'd', createdAt: new Date(2025, 11, 3, 9).toISOString() },
        ];
        const groups = groupByDate(items, t, 'en', now);
        expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', 'October', 'December 2025']);
        expect(groups.map((g) => g.items.map((i) => i.id).join())).toEqual(['a', 'b', 'c', 'd']);
    });
});
