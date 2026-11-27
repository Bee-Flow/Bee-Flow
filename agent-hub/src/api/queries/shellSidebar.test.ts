import { describe, expect, it } from 'vitest';
import { coworkCounts } from './shellSidebar';

describe('what the sidebar shows of Cowork', () => {
    it('counts the switched-on assignments, the running ones and the ones waiting for a decision', () => {
        expect(coworkCounts([
            { isActive: true, lastStatus: 'success' },
            { isActive: true, lastStatus: 'running' },
            { isActive: false, currentRunStartedAt: '2026-11-27T10:00:00Z' },
            { isActive: true, lastStatus: 'awaiting_approval' },
            { isActive: false, lastStatus: 'needs_review' },
        ])).toEqual({ active: 3, running: 2, waiting: 2 });
    });

    it('is all zero without assignments', () => {
        expect(coworkCounts([])).toEqual({ active: 0, running: 0, waiting: 0 });
    });
});
