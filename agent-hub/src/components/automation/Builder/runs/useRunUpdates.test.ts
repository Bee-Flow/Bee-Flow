import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { historyUpdates } from './useRunUpdates';

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

function listener() {
    vi.useFakeTimers();
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const updates = historyUpdates(client, { automationId: 'flow', shownRunId: 'run', active: true });
    const dispose = updates.listen();
    return { updates, dispose, fields: () => invalidate.mock.calls.map(([filter]) => filter?.queryKey) };
}

describe('run history live updates', () => {
    it('coalesces a burst of 500 step updates into one read of the visible timeline', async () => {
        const { updates, fields, dispose } = listener();
        for (let i = 0; i < 500; i++) updates.event('step.finished', { runId: 'run' });
        await vi.advanceTimersByTimeAsync(610);
        expect(fields()).toEqual([['automation-runs', 'steps', 'run']]);
        updates.event('step.heartbeat', { runId: 'run' });
        updates.event('step.finished', { runId: 'other' });
        await vi.advanceTimersByTimeAsync(610);
        expect(fields()).toHaveLength(1);
        dispose();
    });

    it('refreshes current data on resume, scopes other runs to the summary and cancels pending work', async () => {
        const { updates, fields, dispose } = listener();
        updates.event('run.started', { runId: 'other' });
        await vi.advanceTimersByTimeAsync(610);
        expect(fields()).toEqual([['automation-runs', 'list', 'flow']]);
        updates.resume();
        await vi.advanceTimersByTimeAsync(610);
        expect(fields().slice(1)).toEqual([
            ['automation-runs', 'list', 'flow'], ['automation-runs', 'run', 'run'], ['automation-runs', 'steps', 'run'],
        ]);
        updates.event('run.finished', { runId: 'run' });
        dispose();
        await vi.advanceTimersByTimeAsync(610);
        expect(fields()).toHaveLength(4);
    });
});
