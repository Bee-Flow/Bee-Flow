// The runs of an assignment (./coworkReads.ts): read on while the newest goes on, and a screen that waits for one run
// hears how it ended or that it cannot be read. The network is the seam.
import { waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { useCoworkRunResult, useCoworkRunsQuery } from './coworkReads';
import { useHandOverDropsStart, useCoworkColleagues } from '../coworkHandOver';

afterEach(() => { vi.unstubAllGlobals(); });
const runs = (status: string) => jsonResponse({ runs: [{ id: 'r1', status, startedAt: '2026-12-01T09:00:00Z' }], total: 1 });

it('the history ends in the state the run ended in', async () => {
    let status = 'running';
    stubRecordingFetch(() => runs(status));
    const { result } = renderHookWithClient(() => useCoworkRunsQuery('w1', 0));
    await waitFor(() => expect(result.current.data?.runs[0]?.status).toBe('running'));
    status = 'stopped';
    await waitFor(() => expect(result.current.data?.runs[0]?.status).toBe('stopped'), { timeout: 5000 });
}, 10_000);

it('a screen that waits for a run hears how it ended', async () => {
    let status = 'running';
    stubRecordingFetch(() => runs(status));
    const { result } = renderHookWithClient(() => useCoworkRunResult('w1'));
    await waitFor(() => expect(result.current.run?.status).toBe('running'));
    expect(result.current.over).toBe(false);
    status = 'error';
    await waitFor(() => expect(result.current.over).toBe(true), { timeout: 5000 });
}, 10_000);

it('and that it cannot be read, instead of waiting for ever', async () => {
    stubRecordingFetch(() => jsonResponse({ error: 'Not found', code: 'cowork_refused' }, 404));
    const { result } = renderHookWithClient(() => useCoworkRunResult('w1'));
    await waitFor(() => expect(result.current.error).toBeTruthy());
});

it('handing over says whether the start stays behind', async () => {
    stubRecordingFetch(() => jsonResponse({ colleagues: [{ id: 'u2', name: 'Bob' }], dropsStart: true }));
    const { result } = renderHookWithClient(() => ({ drops: useHandOverDropsStart('w1', true), who: useCoworkColleagues('w1', true) }));
    await waitFor(() => expect(result.current.drops).toBe(true));
    expect(result.current.who.data).toEqual([{ id: 'u2', name: 'Bob' }]);
});
