// The test step of "New assignment" (./useAssignmentTest.ts) against a recording fetch: a Stop the server refuses is
// said, and the test it meant to stop goes on being shown as it is.
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import useAssignmentTest from './useAssignmentTest';

afterEach(() => { vi.unstubAllGlobals(); });

const PAYLOAD = { title: 'Weekly summary', prompt: 'Summarise the week.', repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00' };

function serve(stop: () => Response) {
    return stubRecordingFetch(({ method, url }) => {
        if (method === 'POST' && url.endsWith('/stop')) return stop();
        if (method === 'POST' && url.endsWith('/api/cowork')) return jsonResponse({ id: 'c1' });
        if (url.includes('/plan')) return jsonResponse({ job: { id: 'job', status: 'running', phase: 'trying' } });
        return jsonResponse({});
    });
}

async function running() {
    const hook = renderHookWithClient(() => useAssignmentTest({ fallback: 'It did not work.', onTurnedOn: () => {} }));
    await act(async () => { await hook.result.current.start({ ...PAYLOAD, setup: { steps: true } } as never); });
    await waitFor(() => expect(hook.result.current.state.phase).toBe('testing'));
    return hook;
}

describe('Stop during the test', () => {
    it('says why a refused Stop did not stop it, and the test stays shown as running', async () => {
        serve(() => jsonResponse({ error: 'Nothing is running to stop.' }, 409));
        const { result } = await running();
        await act(async () => { await result.current.stop(); });
        expect(result.current.stopError).toBe('Nothing is running to stop.');
        expect(result.current.stopping).toBe(false);
        expect(result.current.state.phase).toBe('testing');
    });

    it('falls back on its own words when the server gives none, and a Stop that works clears them', async () => {
        let refuse = true;
        serve(() => (refuse ? new Response('', { status: 502 }) : jsonResponse({ stopped: true, what: 'run' })));
        const { result } = await running();
        await act(async () => { await result.current.stop(); });
        expect(result.current.stopError).toBe('Bee could not stop it. Try again.');
        refuse = false;
        await act(async () => { await result.current.stop(); });
        expect(result.current.stopError).toBeNull();
    });
});

it('cannot start a live assignment through the test action', async () => {
    const calls = serve(() => jsonResponse({}));
    const hook = renderHookWithClient(() => useAssignmentTest({ fallback: '', onTurnedOn: () => {} }));
    await act(async () => { await hook.result.current.start(PAYLOAD as never); });
    expect(calls.filter(call => call.method === 'POST')).toHaveLength(0);
});
