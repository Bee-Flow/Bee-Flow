import { describe, expect, it } from 'vitest';
import { groupChatHistory } from './chatHistoryGroups';

const t = (_key: string, fallback?: string) => fallback ?? _key;
const shape = (groups: ReturnType<typeof groupChatHistory>) => groups.map(g => [g.label, g.items.map(c => c.id)]);

describe('groupChatHistory', () => {
    const now = new Date(2026, 10, 28, 10, 0, 0);
    const at = (daysAgo: number) => new Date(2026, 10, 28 - daysAgo, 12, 0, 0).toISOString();

    it('groups by Today, Yesterday, Previous 7 days, Previous 30 days, then month names, newest first', () => {
        const groups = groupChatHistory([
            { id: 'sep', updated_at: new Date(2026, 8, 3, 12).toISOString() },
            { id: 'today', updated_at: at(0) },
            { id: 'w2', updated_at: at(5) },
            { id: 'w1', updated_at: at(2) },
            { id: 'yest', updated_at: at(1) },
            { id: 'm', updated_at: at(20) },
            { id: 'oct', updated_at: new Date(2026, 9, 2, 12).toISOString() },
            { id: 'old', updated_at: new Date(2025, 11, 5, 12).toISOString() },
        ], t, 'en', now);
        expect(shape(groups)).toEqual([
            ['Today', ['today']],
            ['Yesterday', ['yest']],
            ['Previous 7 days', ['w1', 'w2']],
            ['Previous 30 days', ['m']],
            ['October', ['oct']],
            ['September', ['sep']],
            ['December 2025', ['old']],
        ]);
    });

    it('names months in the given locale', () => {
        const groups = groupChatHistory([{ id: 'a', updated_at: new Date(2026, 8, 3, 12).toISOString() }], t, 'nl', now);
        expect(groups[0].label).toBe('september');
    });
});
