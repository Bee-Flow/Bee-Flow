import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stub } from '@/test/mocks';
import { useActiveRunIds } from './useActiveRunIds';
import type { RunStreamOptions } from '@/hooks/useAutomationApi';

type Api = Parameters<typeof useActiveRunIds>[0];
const active = (...ids: string[]) => ({ active: ids.map(automationId => ({ automationId })) });

function mount(getActiveRuns: () => Promise<unknown>) {
    const api = stub<Api>({ getActiveRuns });
    const refresh = vi.fn(async () => {});
    const hook = renderHook(() => useActiveRunIds(api, refresh));
    return { ...hook, refresh };
}

const advance = async (ms = 5000) => {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};

describe('active automation indicators', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => {
        cleanup();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('updates only for different ids and refreshes outcomes when the last run of an automation finishes', async () => {
        const getActiveRuns = vi.fn()
            .mockResolvedValueOnce(active('a', 'b', 'a'))
            .mockResolvedValueOnce(active('b', 'a'))
            .mockResolvedValueOnce(active('c', 'a'))
            .mockResolvedValueOnce(active());
        const { result, refresh } = mount(getActiveRuns);
        await advance(0);
        const first = result.current;
        expect([...first]).toEqual(['a', 'b']);
        await advance();
        expect(result.current).toBe(first);
        expect(refresh).not.toHaveBeenCalled();
        await advance();
        expect([...result.current]).toEqual(['c', 'a']);
        expect(refresh).toHaveBeenCalledTimes(1);
        await advance();
        expect(result.current.size).toBe(0);
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('skips overlapping polls and ignores a late result after unmount', async () => {
        let finish!: (value: ReturnType<typeof active>) => void;
        const pending = new Promise<ReturnType<typeof active>>(resolve => { finish = resolve; });
        const getActiveRuns = vi.fn()
            .mockResolvedValueOnce(active('a'))
            .mockReturnValueOnce(pending);
        const { refresh, unmount } = mount(getActiveRuns);
        await advance(20000);
        expect(getActiveRuns).toHaveBeenCalledTimes(2);
        unmount();
        finish(active());
        await advance();
        expect(refresh).not.toHaveBeenCalled();
        expect(getActiveRuns).toHaveBeenCalledTimes(2);
    });

    it('retains the last good state during network errors and resumes as soon as the tab is visible', async () => {
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        const getActiveRuns = vi.fn()
            .mockResolvedValueOnce(active('a'))
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({ active: null })
            .mockResolvedValueOnce(active());
        const { result, refresh } = mount(getActiveRuns);
        await advance(15000);
        expect(getActiveRuns).not.toHaveBeenCalled();
        visibility.mockReturnValue('visible');
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect([...result.current]).toEqual(['a']);
        await advance(10000);
        expect([...result.current]).toEqual(['a']);
        expect(refresh).not.toHaveBeenCalled();
        await advance();
        expect(result.current.size).toBe(0);
        expect(refresh).toHaveBeenCalledOnce();
    });

    it('does not pulse for a paused approval or form', async () => {
        const api = vi.fn().mockResolvedValue({ active: [
            { automationId: 'review', status: 'awaiting_approval' },
            { automationId: 'form', status: 'awaiting_form' },
            { automationId: 'busy', status: 'queued' },
        ] });
        const { result } = mount(api);
        await advance(0);
        expect([...result.current]).toEqual(['busy']);
    });

    it('reconciles a finish that arrived during an earlier snapshot even after a failed refresh', async () => {
        let finish!: (value: ReturnType<typeof active>) => void;
        const pending = new Promise<ReturnType<typeof active>>(resolve => { finish = resolve; });
        const getActiveRuns = vi.fn()
            .mockReturnValueOnce(pending)
            .mockRejectedValueOnce(new Error('temporary outage'))
            .mockResolvedValue(active());
        let connection: RunStreamOptions = {};
        const streamRuns = (options: RunStreamOptions = {}) => new Promise<void>(resolve => {
            connection = options;
            options.onOpen?.();
            options.signal?.addEventListener('abort', () => resolve());
        });
        const api = stub<Api>({ getActiveRuns, streamRuns });
        const refresh = vi.fn(async () => {});
        renderHook(() => useActiveRunIds(api, refresh));
        await advance(0);
        connection.onEvent?.('run.finished', { runId: 'quick' });
        finish(active());
        await advance(400);
        expect(refresh).not.toHaveBeenCalled();
        await advance(5000);
        expect(refresh).toHaveBeenCalledOnce();
    });

    it('keeps quiet when idle, groups a short run burst and retires the connection inside the editor', async () => {
        const connections: RunStreamOptions[] = [];
        const streamRuns = vi.fn((options: RunStreamOptions = {}) => new Promise<void>(resolve => {
            connections.push(options);
            options.onOpen?.();
            options.signal?.addEventListener('abort', () => resolve());
        }));
        const getActiveRuns = vi.fn().mockResolvedValue(active());
        const api = stub<Api>({ getActiveRuns, streamRuns });
        const refresh = vi.fn(async () => {});
        const { rerender } = renderHook((enabled: boolean) => useActiveRunIds(api, refresh, enabled), { initialProps: true });
        await advance(40_000);
        expect(getActiveRuns).toHaveBeenCalledOnce();
        for (let i = 0; i < 100; i++) {
            connections[0].onEvent?.('run.started', { runId: 'r' + i });
            connections[0].onEvent?.('step.finished', { runId: 'r' + i });
            connections[0].onEvent?.('run.finished', { runId: 'r' + i });
        }
        await advance(490);
        expect(getActiveRuns).toHaveBeenCalledTimes(2);
        expect(refresh).toHaveBeenCalledOnce();
        await advance(50_000);
        expect(getActiveRuns).toHaveBeenCalledTimes(3);
        rerender(false);
        expect(connections[0].signal?.aborted).toBe(true);
        await advance(100_000);
        expect(getActiveRuns).toHaveBeenCalledTimes(3);
        rerender(true);
        await advance(0);
        expect(getActiveRuns).toHaveBeenCalledTimes(4);
        expect(streamRuns).toHaveBeenCalledTimes(2);
    });
});
