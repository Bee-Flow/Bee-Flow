// The plan of an assignment (./coworkPlan.ts): read again while a test runs that this page did not start, with everything
// else Cowork shows once it ended; and a read that failed for a moment is tried again. The network is the seam.
import { waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { useCoworkNeedsYou } from '../coworkNeedsYou';
import { useCoworkPlanQuery, useCoworkPlanTry } from './coworkPlan';

const PLAN = { automationId: 'a', draft: null, approved: null, widens: [], upToDate: false };
const tried = (status: string) => ({ status, tryId: 'try-9', current: true, required: true, blocksApproval: true, summary: null, problems: [], rounds: 1 });
let calls: RecordedCall[] = [];
afterEach(() => { vi.unstubAllGlobals(); });
const count = (end: string) => calls.filter((c) => c.method === 'GET' && c.url.endsWith(end)).length;

it('a test that this page did not start is followed to its end, and then Needs you is read again', async () => {
    let status = 'running';
    calls = stubRecordingFetch(({ url }) => {
        if (url.includes('/plan/try/try-9')) return jsonResponse({ tryId: 'try-9', status: 'running', done: false, summary: null, error: null, durationMs: null, steps: [] });
        return url.endsWith('/plan') ? jsonResponse({ ...PLAN, tried: tried(status) }) : jsonResponse({ needs: [] });
    });
    const { result } = renderHookWithClient(() => {
        const plan = useCoworkPlanQuery('w1');
        const running = plan.data?.tried?.status === 'running' ? plan.data.tried.tryId ?? null : null;
        return { plan, tryOut: useCoworkPlanTry('w1', running), needs: useCoworkNeedsYou() };
    });
    await waitFor(() => expect(result.current.tryOut.state?.tryId).toBe('try-9'));
    const before = count('/needs-you');
    status = 'passed';
    await waitFor(() => expect(result.current.plan.data?.tried?.status).toBe('passed'), { timeout: 6000 });
    await waitFor(() => expect(count('/needs-you')).toBeGreaterThan(before));
}, 15_000);

it('a read that fails for a moment is tried again instead of showing an assignment without steps; a refusal is not', async () => {
    let broken = true;
    calls = stubRecordingFetch(() => {
        if (!broken) return jsonResponse(PLAN);
        broken = false;
        return jsonResponse({ error: 'Internal server error' }, 500);
    });
    const { result } = renderHookWithClient(() => useCoworkPlanQuery('w1'));
    await waitFor(() => expect(result.current.data?.automationId).toBe('a'), { timeout: 5000 });

    calls = stubRecordingFetch(() => jsonResponse({ error: 'Not found', code: 'cowork_refused' }, 404));
    const gone = renderHookWithClient(() => useCoworkPlanQuery('w2'));
    await waitFor(() => expect(gone.result.current.error).toBeTruthy());
    expect(calls).toHaveLength(1);
});
