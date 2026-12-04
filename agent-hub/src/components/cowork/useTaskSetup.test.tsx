// The home follows the making of a new task's steps (./useTaskSetup.ts): the server makes them, so leaving stops nothing
// and coming back finds it again. It never ends silently in "the AI does it each time": a set-up that fails or is
// stopped says why and can be done again. The network is the seam (a recording fetch).
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import useTaskSetup from './useTaskSetup';
import type { CoworkSetup } from '@/api/cowork.types';
import type { PlanJob } from '@/api/coworkPlan.types';

const WAITS: CoworkSetup = { steps: 'wanted', cause: null, since: null, sendsTo: null, askFirst: null, canUndo: false };
const TASK = { id: 'new', title: 'Meeting overview', sentence: 'Summarise my meetings' };
const FOLLOWED = { id: 'new', title: 'Meeting overview', sentence: 'Summarise my meetings' };
const job = (over: Partial<PlanJob> = {}): PlanJob => ({ id: 'j1', kind: 'make', status: 'running', phase: 'thinking', round: 0, steps: [], step: null, tryId: null, startedAt: '2026-12-01T08:00:00Z', finishedAt: null, errorCode: null, error: null, summary: null, stale: false, ...over });

let calls: RecordedCall[];
const posts = (path: string) => calls.filter((c) => c.method === 'POST' && c.url.endsWith(path));
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

/** A server with one job, which the test moves on; `tried` is what the plan says of its test. */
function serve(first: PlanJob | null = null, { refuse, tried = null, stopRefused }: { refuse?: { error: string; code: string }; tried?: object | null; stopRefused?: Response } = {}) {
    const world: { job: PlanJob | null; approved: object | null; gone: boolean } = { job: first, approved: null, gone: false };
    calls = stubRecordingFetch(({ url, method }) => {
        if (method === 'POST' && url.endsWith('/plan/make')) {
            if (refuse) return jsonResponse(refuse, 409);
            world.job = job();
            return jsonResponse({ job: world.job });
        }
        if (method === 'POST' && url.endsWith('/stop') && stopRefused) return stopRefused;
        if (method === 'POST' && url.endsWith('/stop')) { world.job = job({ status: 'stopped', phase: null }); return jsonResponse({ stopped: true, what: 'making' }); }
        if (url.endsWith('/plan') && world.gone) return jsonResponse({ error: 'Not found' }, 404);
        if (url.endsWith('/plan')) return jsonResponse({ automationId: 'auto-1', draft: null, approved: world.approved, widens: [], upToDate: !!world.approved, tried, job: world.job });
        return jsonResponse(url.endsWith('/api/cowork/new') ? { ...TASK, runCount: 0, setup: WAITS } : {});
    });
    return world;
}

function follow() {
    const onReady = vi.fn();
    return { onReady, hook: renderHookWithClient(() => useTaskSetup(onReady)) };
}
const soon = { timeout: 4000 };

describe('useTaskSetup', () => {
    it('starts the making on the server, follows where it is, and says once that it is ready', async () => {
        const world = serve();
        const { onReady, hook } = follow();
        await act(async () => { await hook.result.current.begin({ ...TASK, setup: WAITS }); });
        expect(posts('/plan/make').map((c) => c.body)).toEqual([{ background: true }]);
        await waitFor(() => expect(hook.result.current.setup).toMatchObject({ ...FOLLOWED, status: 'running', phase: 'thinking' }));
        world.job = job({ phase: 'trying', steps: [{ id: 'mail', title: 'Read the mail', kind: 'fixed', app: 'outlook' }], step: { number: 1, total: 3, title: 'Read the mail' } });
        await waitFor(() => expect(hook.result.current.setup).toMatchObject({ phase: 'trying', step: { number: 1 }, apps: ['outlook'] }), soon);
        expect(onReady).not.toHaveBeenCalled();
        world.job = job({ status: 'done', phase: null });
        await waitFor(() => expect(onReady).toHaveBeenCalledWith(expect.objectContaining(FOLLOWED)), soon);
        expect(hook.result.current.setup).toMatchObject({ status: 'ready', attention: false });
        expect(onReady).toHaveBeenCalledTimes(1);
    });

    it('a making that fails keeps the sentence and the reason, and Try again makes the steps once more', async () => {
        const world = serve();
        const { onReady, hook } = follow();
        await act(async () => { await hook.result.current.begin({ ...TASK, setup: WAITS }); });
        world.job = job({ status: 'failed', phase: null, error: 'It took too long. Try again.' });
        await waitFor(() => expect(hook.result.current.setup).toMatchObject({ ...FOLLOWED, status: 'failed', why: 'It took too long. Try again.' }), soon);
        expect(onReady).not.toHaveBeenCalled();
        await act(async () => { hook.result.current.again(); });
        await waitFor(() => expect(posts('/plan/make')).toHaveLength(2));
        await waitFor(() => expect(hook.result.current.setup?.status).toBe('running'));
    });

    it('a refusal before the making even starts is the same: its own sentence, and nothing is decided for its owner', async () => {
        serve(null, { refuse: { error: 'No AI model is configured for this workspace.', code: 'cowork_planner_no_model' } });
        const { onReady, hook } = follow();
        await act(async () => { await hook.result.current.begin({ ...TASK, setup: WAITS }); });
        expect(hook.result.current.setup).toMatchObject({ status: 'failed', why: 'No AI model is configured for this workspace.' });
        expect(onReady).not.toHaveBeenCalled();
    });

    it('asks for attention when the steps are there but their test stopped approval', async () => {
        const world = serve(null, { tried: { status: 'failed', current: true, blocksApproval: true } });
        const { hook } = follow();
        await act(async () => { await hook.result.current.begin({ ...TASK, setup: WAITS }); });
        world.job = job({ status: 'done', phase: null });
        await waitFor(() => expect(hook.result.current.setup).toMatchObject({ status: 'ready', attention: true }), soon);
    });

    it('a task whose organisation has no fixed steps is the AI\'s from the start: nothing is made, its page opens', async () => {
        serve();
        const { onReady, hook } = follow();
        await act(async () => { await hook.result.current.begin({ ...TASK, setup: { ...WAITS, steps: null } }); });
        expect(posts('/plan/make')).toHaveLength(0);
        expect(onReady).toHaveBeenCalledWith(FOLLOWED);
        expect(hook.result.current.setup).toBeNull();
    });

    it('given only its id and name, it reads the task first to know whether it waits for its steps', async () => {
        serve();
        const { hook } = follow();
        await act(async () => { await hook.result.current.begin(TASK); });
        expect(calls.findIndex((c) => c.url.endsWith('/api/cowork/new'))).toBeLessThan(calls.findIndex((c) => c.url.endsWith('/plan/make')));
        expect(posts('/plan/make')).toHaveLength(1);
    });

    it('leaving stops nothing, and coming back finds it where it is', async () => {
        const world = serve();
        const first = follow();
        await act(async () => { await first.hook.result.current.begin({ ...TASK, setup: WAITS }); });
        first.hook.unmount();
        expect(posts('/stop')).toHaveLength(0);
        world.job = job({ phase: 'saving' });
        const { onReady, hook } = follow();
        await waitFor(() => expect(hook.result.current.setup).toMatchObject({ ...FOLLOWED, status: 'running', phase: 'saving' }));
        world.job = job({ status: 'done', phase: null });
        await waitFor(() => expect(onReady).toHaveBeenCalled(), soon);
        expect(posts('/plan/make')).toHaveLength(1);
    });

    it('one that ended while the page was away is shown as ready, and takes nobody anywhere', async () => {
        const world = serve();
        const first = follow();
        await act(async () => { await first.hook.result.current.begin({ ...TASK, setup: WAITS }); });
        first.hook.unmount();
        world.job = job({ status: 'done', phase: null });
        const { onReady, hook } = follow();
        await waitFor(() => expect(hook.result.current.setup).toMatchObject({ ...FOLLOWED, status: 'ready' }));
        expect(onReady).not.toHaveBeenCalled();
        act(() => hook.result.current.dismiss());
        expect(hook.result.current.setup).toBeNull();
        hook.unmount();
        expect(follow().hook.result.current.setup).toBeNull();
    });

    it.each(['approved', 'deleted'] as const)('one that was %s on its own page meanwhile is no longer shown here', async (how) => {
        const world = serve();
        const first = follow();
        await act(async () => { await first.hook.result.current.begin({ ...TASK, setup: WAITS }); });
        first.hook.unmount();
        world.job = job({ status: 'done', phase: null });
        if (how === 'approved') world.approved = { version: 1, fingerprint: 'fp' };
        else world.gone = true;
        const { onReady, hook } = follow();
        await waitFor(() => expect(hook.result.current.setup).toBeNull());
        expect(onReady).not.toHaveBeenCalled();
        hook.unmount();
        expect(follow().hook.result.current.setup).toBeNull();
    });

    it('Stop stops it on the server, and the task is there to make its steps later', async () => {
        serve();
        const { onReady, hook } = follow();
        await act(async () => { await hook.result.current.begin({ ...TASK, setup: WAITS }); });
        act(() => hook.result.current.stop());
        await waitFor(() => expect(hook.result.current.setup).toMatchObject({ ...FOLLOWED, status: 'stopped' }));
        expect(posts('/api/cowork/new/stop')).toHaveLength(1);
        expect(onReady).not.toHaveBeenCalled();
    });

    it('a Stop the server refuses is said, and the making it meant to stop goes on being followed', async () => {
        serve(null, { stopRefused: jsonResponse({ error: 'Nothing is being made right now.' }, 409) });
        const { hook } = follow();
        await act(async () => { await hook.result.current.begin({ ...TASK, setup: WAITS }); });
        act(() => hook.result.current.stop());
        await waitFor(() => expect(hook.result.current.stopError).toBe('Nothing is being made right now.'));
        expect(hook.result.current.setup).toMatchObject({ status: 'running', stopping: false });
    });

    it('a Stop that fails without a reason says so in the reader\'s words', async () => {
        serve(null, { stopRefused: new Response('', { status: 502 }) });
        const { hook } = follow();
        await act(async () => { await hook.result.current.begin({ ...TASK, setup: WAITS }); });
        act(() => hook.result.current.stop());
        await waitFor(() => expect(hook.result.current.stopError).toBe('Bee could not stop it. Try again.'));
    });
});
