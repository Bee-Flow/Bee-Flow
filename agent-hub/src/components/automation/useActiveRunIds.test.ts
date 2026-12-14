import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stub } from '@/test/mocks';
import { useActiveRunIds } from './useActiveRunIds';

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
});
