import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
vi.mock('@/components/shared/Toast', () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    return { default: toast, toast };
});

import useActionRunner from './useActionRunner';
import { authFetch } from '@/utils/helpers';
import toast from '@/components/shared/Toast';
import { asMock } from '@/test/mocks';

// Matches POLL_INTERVAL_MS in actionRunner/core.ts.
const POLL_INTERVAL_MS = 2000;

// A minimal fetch Response stub.
const resp = (status: number, body: unknown, ok = status >= 200 && status < 300) => ({
    ok,
    status,
    json: async () => body,
});

function actionDef(overrides = {}) {
    return {
        actions: {
            act_run: {
                kind: 'run_automation',
                onSuccess: { toast: { tone: 'success', message: 'Done' } },
                onError: { toast: { tone: 'danger', message: 'It failed' }, navigateTo: 'scr_err' },
                ...overrides,
            },
        },
    };
}

describe('useActionRunner', () => {
    beforeEach(() => {
        asMock(authFetch).mockReset();
        asMock(toast.success).mockReset();
        asMock(toast.error).mockReset();
        asMock(toast.info).mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    // ---- BUG 6: unmount cancellation must not fire onError effects ----------
    it('does NOT fire the onError toast/navigate when unmounted mid-poll', async () => {
        vi.useFakeTimers();
        asMock(authFetch).mockImplementation((url: string) => {
            if (String(url).includes('/actions/runs/')) {
                // poll GET — never reached (we unmount before the sleep fires)
                return Promise.resolve(resp(200, { status: 'running' }));
            }
            // A pending 202 that DOES carry a run id — only that shape polls.
            return Promise.resolve(resp(202, { status: 'pending', runId: 'r1' }));
        });

        const onNavigate = vi.fn();
        const { result, unmount } = renderHook(() => useActionRunner('app1', actionDef(), { onNavigate }));

        let runPromise;
        await act(async () => {
            runPromise = result.current.runAction('act_run');
            for (let i = 0; i < 6; i++) await Promise.resolve();
        });
        // Parked inside pollRun's sleep — only the POST has fired so far.
        expect(authFetch).toHaveBeenCalledTimes(1);

        // Leave run mode / unmount → aliveRef flips false.
        act(() => { unmount(); });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
        });
        await runPromise;

        expect(toast.error).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
        expect(onNavigate).not.toHaveBeenCalled();
    });

    it.each([
        ['awaiting_callback', 'external service'],
        ['awaiting_time', 'scheduled time'],
    ])('holds completion effects for a saved wait in %s', async (status, hint) => {
        const handle = { runId: 'saved', status, output: null };
        asMock(authFetch).mockResolvedValue(resp(200, handle));
        const onNavigate = vi.fn();
        const { result } = renderHook(() => useActionRunner('app1', actionDef(), { onNavigate }));
        await act(async () => { await result.current.runAction('act_run'); });
        expect(toast.info).toHaveBeenCalledWith(expect.stringContaining(hint));
        expect(toast.error).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
        expect(onNavigate).not.toHaveBeenCalled();
        expect(result.current.actionState.act_run.result).toEqual(handle);
    });

    it('a genuine failure DOES fire the onError toast', async () => {
        asMock(authFetch).mockResolvedValue(resp(500, { error: 'boom' }));
        const onNavigate = vi.fn();
        const { result } = renderHook(() => useActionRunner('app1', actionDef(), { onNavigate }));

        await act(async () => { await result.current.runAction('act_run'); });

        expect(toast.error).toHaveBeenCalledWith('It failed');
        expect(onNavigate).toHaveBeenCalledWith('scr_err');
        expect(result.current.actionState.act_run.status).toBe('error');
    });

    // ---- BUG 8: a 202 without a pending marker or runId is not success ------
    it('treats a 202 without status:pending or a runId as a failure', async () => {
        asMock(authFetch).mockResolvedValue(resp(202, { result: { rows: [] } }));
        const { result } = renderHook(() => useActionRunner('app1', actionDef(), {}));

        await act(async () => { await result.current.runAction('act_run'); });

        // No poll attempted (single call), and it did NOT render as success.
        expect(authFetch).toHaveBeenCalledTimes(1);
        expect(result.current.actionState.act_run.status).toBe('error');
        expect(toast.error).toHaveBeenCalledWith('It failed');
        expect(toast.success).not.toHaveBeenCalled();
    });

    // ---- a 202 WITHOUT a run id: nothing to poll, and no false failure ------
    it('a pending 202 with runId:null does not poll and does not report a failure', async () => {
        // The shape the /run bridge answers when the sync wait times out.
        asMock(authFetch).mockResolvedValue(resp(202, { runId: null, status: 'pending' }));
        const onNavigate = vi.fn();
        const { result } = renderHook(() => useActionRunner('app1', actionDef(), { onNavigate }));

        await act(async () => { await result.current.runAction('act_run'); });

        // Only the POST — no GET on /actions/runs/undefined.
        expect(authFetch).toHaveBeenCalledTimes(1);
        expect(result.current.actionState.act_run.status).toBe('idle');
        expect(toast.error).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
        expect(onNavigate).not.toHaveBeenCalled();   // onError effects must NOT fire
        expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/still running/i));
    });

    it('a pending 202 WITH a runId polls that run to a terminal result', async () => {
        vi.useFakeTimers();
        asMock(authFetch).mockImplementation((url: string) => {
            if (String(url).includes('/actions/runs/')) {
                return Promise.resolve(resp(200, { status: 'succeeded', result: { ok: 1 } }));
            }
            return Promise.resolve(resp(202, { runId: 'run_7', status: 'pending' }));
        });

        const { result } = renderHook(() => useActionRunner('app1', actionDef(), {}));

        let runPromise: Promise<void>;
        await act(async () => {
            runPromise = result.current.runAction('act_run');
            for (let i = 0; i < 6; i++) await Promise.resolve();
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS); });
        await act(async () => { await runPromise; });

        expect(String(asMock(authFetch).mock.calls[1][0])).toContain('/actions/runs/run_7');
        expect(result.current.actionState.act_run.status).toBe('success');
        expect(toast.success).toHaveBeenCalledWith('Done');
    });

    it('a 202 carrying a runId re-polls to a terminal result', async () => {
        vi.useFakeTimers();
        asMock(authFetch).mockImplementation((url: string) => {
            if (String(url).includes('/actions/runs/')) {
                return Promise.resolve(resp(200, { status: 'succeeded', result: { ok: 1 } }));
            }
            return Promise.resolve(resp(202, { runId: 'r9' })); // no status field
        });

        const { result } = renderHook(() => useActionRunner('app1', actionDef(), {}));

        let runPromise: Promise<void>;
        await act(async () => {
            runPromise = result.current.runAction('act_run');
            for (let i = 0; i < 6; i++) await Promise.resolve();
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS); });
        await act(async () => { await runPromise; });

        expect(result.current.actionState.act_run.status).toBe('success');
        expect(result.current.actionState.act_run.result).toEqual({ ok: 1 });
        expect(toast.success).toHaveBeenCalledWith('Done');
    });

    it('a synchronous 200 result resolves to success', async () => {
        asMock(authFetch).mockResolvedValue(resp(200, { result: { count: 3 } }));
        const { result } = renderHook(() => useActionRunner('app1', actionDef(), {}));

        await act(async () => { await result.current.runAction('act_run'); });

        expect(result.current.actionState.act_run.status).toBe('success');
        expect(result.current.actionState.act_run.result).toEqual({ count: 3 });
        expect(toast.success).toHaveBeenCalledWith('Done');
    });

    it('tells onSettled whether the run went to the end, and never sends it with the run', async () => {
        asMock(authFetch).mockResolvedValue(resp(200, { result: { count: 3 } }));
        const { result } = renderHook(() => useActionRunner('app1', actionDef(), {}));
        const settled: boolean[] = [];
        await act(async () => { await result.current.runAction('act_run', { value: 1, onSettled: (ok) => { settled.push(ok); } }); });
        expect(String(asMock(authFetch).mock.calls[0][1]?.body ?? '')).not.toContain('onSettled');

        asMock(authFetch).mockResolvedValue(resp(500, { error: 'boom' }));
        await act(async () => { await result.current.runAction('act_run', { onSettled: (ok) => { settled.push(ok); } }); });
        await act(async () => { await result.current.runAction('act_missing', { onSettled: (ok) => { settled.push(ok); } }); });
        expect(settled).toEqual([true, false, false]);
    });
});
