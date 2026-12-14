import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@/components/shared/Toast';
import useCanvasRunActions from './useCanvasRunActions';

function setup(onStopRun: () => Promise<boolean>) {
    const deps = { openNdv: vi.fn(), onStopRun: vi.fn(onStopRun), onFollowRun: vi.fn(), onRestartWithAnswers: vi.fn(async () => {}) };
    return { ...renderHook(id => useCanvasRunActions(deps, id), { initialProps: 'original' }), deps };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('canvas stop and restart', () => {
    it.each(['refused', 'unreachable'])('refreshes but does not restart a test after a stop is %s', async refusal => {
        const error = vi.spyOn(toast, 'error').mockImplementation(() => 0 as never);
        const h = setup(async () => {
            if (refusal === 'unreachable') throw new Error('offline');
            return false;
        });
        await act(async () => { h.result.current?.onRestart?.(); });
        expect(error).toHaveBeenCalledOnce();
        expect(h.deps.onFollowRun).toHaveBeenCalledWith('original');
        expect(h.deps.onRestartWithAnswers).not.toHaveBeenCalled();
        expect(h.result.current?.pendingAction).toBeNull();
    });

    it('deduplicates same-tick clicks and waits for an accepted stop before reusing answers', async () => {
        let done = (_: boolean) => {};
        const h = setup(() => new Promise(resolve => { done = resolve; }));
        await act(async () => {
            h.result.current?.onRestart?.();
            h.result.current?.onRestart?.();
            h.result.current?.onStop?.();
        });
        expect(h.result.current?.pendingAction).toBe('restart');
        expect(h.deps.onStopRun).toHaveBeenCalledOnce();
        expect(h.deps.onStopRun).toHaveBeenCalledWith('original', { requireWait: true });
        expect(h.deps.onRestartWithAnswers).not.toHaveBeenCalled();
        await act(async () => { done(true); });
        expect(h.deps.onRestartWithAnswers).toHaveBeenCalledWith('original');
        expect(h.deps.onRestartWithAnswers).toHaveBeenCalledOnce();
    });

    it('ignores a delayed acknowledgement after following a different run', async () => {
        let done = (_: boolean) => {};
        const h = setup(() => new Promise(resolve => { done = resolve; }));
        await act(async () => { h.result.current?.onRestart?.(); });
        h.rerender('another');
        expect(h.result.current?.pendingAction).toBeNull();
        await act(async () => { done(true); });
        expect(h.deps.onRestartWithAnswers).not.toHaveBeenCalled();
        expect(h.deps.onFollowRun).not.toHaveBeenCalled();
    });

    it('reads the latest status on stop alone', async () => {
        const h = setup(async () => true);
        act(() => { h.result.current?.onStop?.(); });
        await waitFor(() => expect(h.deps.onFollowRun).toHaveBeenCalledWith('original'));
        expect(h.deps.onRestartWithAnswers).not.toHaveBeenCalled();
    });
});
