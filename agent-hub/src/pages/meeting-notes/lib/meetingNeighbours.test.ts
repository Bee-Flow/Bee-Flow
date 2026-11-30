import { describe, expect, it, vi } from 'vitest';
import { neighboursOf } from './meetingNeighbours';

const items = [
    { id: 'old', createdAt: '2026-11-01T09:00:00Z' },
    { id: 'new', createdAt: '2026-11-27T09:00:00Z' },
    { id: 'mid', createdAt: '2026-11-15T09:00:00Z' },
];

describe('newer / older meeting', () => {
    it('follows the list order, newest first, whatever order the items came in', () => {
        const select = vi.fn();
        const n = neighboursOf(items, 'mid', select);
        n?.newer?.();
        n?.older?.();
        expect(select.mock.calls).toEqual([['new'], ['old']]);
    });

    it('has no newer at the top and no older at the bottom', () => {
        expect(neighboursOf(items, 'new', vi.fn())?.newer).toBeNull();
        expect(neighboursOf(items, 'old', vi.fn())?.older).toBeNull();
    });

    it('is absent when the meeting is not in the list', () => {
        expect(neighboursOf(items, 'elsewhere', vi.fn())).toBeNull();
        expect(neighboursOf(items, null, vi.fn())).toBeNull();
    });
});
