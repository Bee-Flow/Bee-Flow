// Making the steps of an assignment (./useCoworkPlanMaker.ts): the server's job is followed wherever it was started, found
// again after a reload, left alone when the page is left, and its end is what `start` answers. The network is the seam.
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import useCoworkPlanMaker from './useCoworkPlanMaker';

const JOB = { id: 'job-1', kind: 'make', status: 'running', phase: 'thinking', round: 0, steps: [], step: null, tryId: null, startedAt: '2026-12-01T09:00:00Z', finishedAt: null, errorCode: null, error: null, summary: null, stale: false };
const PLAN = { automationId: 'auto-1', draft: null, approved: null, widens: [], upToDate: false };
const STEPS = [{ id: 'a', title: 'Get the mail', kind: 'fixed', app: 'gmail' }];
const DONE = { ...JOB, status: 'done', phase: null, steps: STEPS, summary: 'It reads the mail.' };

let calls: RecordedCall[] = [];
afterEach(() => { vi.unstubAllGlobals(); });
const posted = (end: string) => calls.filter((c) => c.method === 'POST' && c.url.endsWith(end));

/** The server: the plan's job is the next of `jobs` at each read, and the last one from then on. */
function serve(jobs: unknown[], make: () => Response = () => jsonResponse({ job: JOB }, 202)) {
    const left = [...jobs];
    calls = stubRecordingFetch(({ url, method }) => {
        if (url.endsWith('/plan/make')) return make();
        if (method === 'GET' && url.endsWith('/plan')) return jsonResponse({ ...PLAN, job: left.length > 1 ? left.shift() : left[0] ?? null });
        return jsonResponse({});
    });
    return renderHookWithClient(() => useCoworkPlanMaker('w1'));
}
const slow = { timeout: 8000 };

describe('useCoworkPlanMaker', () => {
    it('starts the job, follows it to its end and answers the plan as it then is', async () => {
        const hook = serve([null, { ...JOB, phase: 'trying', steps: STEPS, step: { id: 'a', number: 1, total: 1, title: 'Get the mail', kind: 'fixed', app: null, type: 'x' } }, DONE]);
        await waitFor(() => expect(calls.some((c) => c.url.endsWith('/plan'))).toBe(true));
        let answer: unknown;
        act(() => { void hook.result.current.start(false, 'auto-0').then((plan) => { answer = plan; }); });
        await waitFor(() => expect(hook.result.current.making.phase).toBe('trying'), slow);
        expect(hook.result.current.making).toMatchObject({ running: true, steps: STEPS, testStep: { title: 'Get the mail' } });
        await waitFor(() => expect(hook.result.current.making.running).toBe(false), slow);
        expect(hook.result.current.making).toMatchObject({ summary: 'It reads the mail.', error: null });
        await waitFor(() => expect(answer).toMatchObject({ automationId: 'auto-1', job: { status: 'done' } }));
        expect(posted('/plan/make')[0]?.body).toMatchObject({ background: true, replaceId: 'auto-0' });
    }, 20_000);

    it('finds a making again that this screen did not start, and tells how it ended', async () => {
        const hook = serve([{ ...JOB, phase: 'drafted', steps: STEPS }, { ...JOB, status: 'failed', phase: null, errorCode: 'interrupted', error: 'Making the steps was cut off because the server restarted. Make them again.' }]);
        await waitFor(() => expect(hook.result.current.making).toMatchObject({ running: true, phase: 'drafted', steps: STEPS }));
        await waitFor(() => expect(hook.result.current.making.error).toMatch(/cut off/), slow);
        expect(posted('/plan/make')).toHaveLength(0);
    }, 20_000);

    it('an older making is not told as if it ended here', async () => {
        const hook = serve([{ ...JOB, status: 'failed', phase: null, errorCode: 'cowork_planner_empty', error: 'No plan could be made.' }]);
        await waitFor(() => expect(hook.result.current.job?.status).toBe('failed'));
        expect(hook.result.current.making).toMatchObject({ running: false, error: null });
    });

    it('leaving the page stops nothing: no stop is sent, and the start answers nothing', async () => {
        const hook = serve([null, JOB]);
        await waitFor(() => expect(calls.some((c) => c.url.endsWith('/plan'))).toBe(true));
        let answered = false;
        let answer: unknown = 'none yet';
        act(() => { void hook.result.current.start().then((plan) => { answered = true; answer = plan; }); });
        await waitFor(() => expect(hook.result.current.making.running).toBe(true));
        await waitFor(() => expect(posted('/plan/make')).toHaveLength(1));
        hook.unmount();
        await waitFor(() => expect(answered).toBe(true));
        expect(answer).toBeUndefined();
        expect(posted('/stop')).toHaveLength(0);
    });

    it('a refusal is its sentence; stopping it asks the server', async () => {
        const hook = serve([null], () => jsonResponse({ error: 'No AI model is configured.', code: 'cowork_planner_no_model' }, 409));
        await act(async () => { await hook.result.current.start(); });
        expect(hook.result.current.making).toMatchObject({ running: false, error: 'No AI model is configured.' });
        act(() => hook.result.current.stop());
        await waitFor(() => expect(posted('/api/cowork/w1/stop')).toHaveLength(1));
    });

    it('one its owner stopped is no failure', async () => {
        const hook = serve([JOB, { ...JOB, status: 'stopped', phase: null, errorCode: 'stopped', error: 'You stopped this.' }]);
        await waitFor(() => expect(hook.result.current.making.running).toBe(true));
        await waitFor(() => expect(hook.result.current.making.running).toBe(false), slow);
        expect(hook.result.current.making.error).toBeNull();
    }, 20_000);
});
