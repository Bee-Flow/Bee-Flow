// One assignment, read until what is on the go is over (./coworkTask.ts). The network is the seam.
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { useCoworkItem, useCoworkItemActions } from './coworkTask';
import { isRunning } from './coworkState';

const ITEM = { id: 'w1', title: 'Radar', prompt: 'p', runCount: 3, lastStatus: 'success', currentRunStartedAt: null, lastRunAt: '2026-12-01T09:00:00Z' };
let calls: RecordedCall[] = [];
let item: object = ITEM;
let runNow = () => jsonResponse({ success: true });
const reads = () => calls.filter((c) => c.method === 'GET' && c.url.endsWith('/api/cowork/w1')).length;

beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    item = ITEM;
    runNow = () => jsonResponse({ success: true });
    calls = stubRecordingFetch(({ url, method }) => {
        if (method === 'POST' && url.endsWith('/run-now')) return runNow();
        return method === 'GET' ? jsonResponse(item) : jsonResponse({ success: true });
    });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const open = () => renderHookWithClient(() => ({ item: useCoworkItem('w1'), act: useCoworkItemActions('w1') }));
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it('a run that closed its row last still ends on screen: it is read on until nothing says it runs', async () => {
    item = { ...ITEM, currentRunStartedAt: '2026-12-01T10:00:00Z' };
    const { result } = open();
    await waitFor(() => expect(isRunning(result.current.item.data)).toBe(true));
    item = ITEM;
    await later(4500);
    await waitFor(() => expect(isRunning(result.current.item.data)).toBe(false));
});

it('a run its clock starts while the page is open is noticed', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.item.data).toBeTruthy());
    item = { ...ITEM, lastStatus: 'running' };
    await later(31_000);
    await waitFor(() => expect(isRunning(result.current.item.data)).toBe(true));
});

it('it is read again while its steps are being made, however long that takes', async () => {
    item = { ...ITEM, planJob: { status: 'running' } };
    const { result } = open();
    await waitFor(() => expect(result.current.item.data).toBeTruthy());
    const before = reads();
    await later(15 * 60_000);
    expect(reads() - before).toBeGreaterThan(150);
});

it('"Run now" is running from the press on, also before the server marked the run', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.item.data).toBeTruthy());
    await act(async () => { await result.current.act.runNow.mutateAsync(); });
    await later(4500);
    expect(isRunning(result.current.item.data)).toBe(true);
    item = { ...ITEM, runCount: 4 };
    await later(4500);
    await waitFor(() => expect(isRunning(result.current.item.data)).toBe(false));
});

it('a run that never shows up does not say running for ever', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.item.data).toBeTruthy());
    await act(async () => { await result.current.act.runNow.mutateAsync(); });
    await later(45_000);
    await waitFor(() => expect(isRunning(result.current.item.data)).toBe(false));
});

it('a refused "Run now" says why and puts the assignment back as it was', async () => {
    runNow = () => jsonResponse({ error: 'This assignment is running already.', code: 'cowork_running' }, 400);
    const { result } = open();
    await waitFor(() => expect(result.current.item.data).toBeTruthy());
    await act(async () => { await result.current.act.runNow.mutateAsync().catch(() => undefined); });
    await waitFor(() => expect(result.current.act.runNow.error?.message).toBe('This assignment is running already.'));
    await waitFor(() => expect(isRunning(result.current.item.data)).toBe(false));
});

it('stop asks the server once', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.item.data).toBeTruthy());
    await act(async () => { await result.current.act.stop.mutateAsync(); });
    expect(calls.filter((c) => c.url.endsWith('/api/cowork/w1/stop'))).toHaveLength(1);
});

it('clears the optimistic status even if the request was refused and refreshing fails', async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.item.data).toBeTruthy());
    stubRecordingFetch(({ method }) => method === 'POST' ? jsonResponse({ success: false }) : jsonResponse({}, 503));
    await act(async () => { await expect(result.current.act.runNow.mutateAsync()).rejects.toThrow(); });
    await waitFor(() => expect(result.current.item.data?.lastStatus).toBe('success'));
});

it('does not close a task after a refused delete', async () => {
    const onRemoved = vi.fn();
    const { result } = renderHookWithClient(() => useCoworkItemActions('w1', { onRemoved }));
    stubRecordingFetch(() => jsonResponse({ success: false }));
    await act(async () => { await expect(result.current.remove.mutateAsync()).rejects.toThrow(); });
    expect(onRemoved).not.toHaveBeenCalled();
});

it('a one-off whose time comes while the page is open is read again then, not up to half a minute later', async () => {
    item = { ...ITEM, runCount: 0, lastRunAt: null, lastStatus: null, isActive: true, nextRunAt: new Date(Date.now() + 10_000).toISOString() };
    const { result } = open();
    await waitFor(() => expect(result.current.item.data).toBeTruthy());
    const before = reads();
    await later(11_500);
    expect(reads() - before).toBeGreaterThan(0);
});
