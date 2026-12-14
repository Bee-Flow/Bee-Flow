import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import useAutomationApi from '@/hooks/useAutomationApi';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';

afterEach(() => vi.unstubAllGlobals());

describe('Recovering an interrupted builder start', () => {
    it('reconciles only its own receipts across tabs and form, dry, and live tests without sending twice', async () => {
        const keys: string[] = [];
        const calls = stubRecordingFetch(({ method, url, body }) => {
            if (method === 'POST') {
                const key = (body as { startRequestId: string }).startRequestId;
                keys.push(key);
                if (url.endsWith('/dry-run')) return jsonResponse({ code: 'run_start_exists' }, 409);
                if (url.endsWith('/form-test')) return new Response('{"runId":', { status: 202 });
                return jsonResponse({}, 504);
            }
            const key = new URL(url, 'http://localhost').searchParams.get('startRequestId');
            const n = keys.indexOf(key || '');
            return jsonResponse({ startRequestId: key, runId: n < 0 ? null : `run-${n}` });
        });
        const one = renderHook(() => useAutomationApi());
        const two = renderHook(() => useAutomationApi());
        const results = await Promise.all([
            one.result.current.run('a1', { test: true, respond: 'created' }),
            two.result.current.run('a1', { test: true, respond: 'created' }),
            one.result.current.formTest('a1', { mode: 'dry', values: {}, respond: 'created' }),
            one.result.current.dryRun('a1', { respond: 'created' }),
        ]);
        expect(new Set(keys).size).toBe(4);
        expect(calls.filter(c => c.method === 'POST')).toHaveLength(4);
        expect(calls.filter(c => c.method === 'GET')).toHaveLength(4);
        expect(results).toEqual(keys.map((_, i) => ({ runId: `run-${i}`, accepted: true, pending: true })));
    });

    it('does not retry or hide the original validation error', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ code: 'automation_changed', error: 'Out of date' }, 409));
        const { result } = renderHook(() => useAutomationApi());
        await expect(result.current.run('a1', { respond: 'created' })).rejects.toMatchObject({ code: 'automation_changed' });
        expect(calls).toHaveLength(1);
    });

    it('aborts pending lookups when the editor closes', async () => {
        let signal: AbortSignal | null | undefined;
        const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
            if (init.method === 'POST') return jsonResponse({}, 502);
            signal = init.signal;
            return new Promise<Response>((_resolve, reject) => {
                signal?.addEventListener('abort', () => reject(new DOMException('Closed', 'AbortError')), { once: true });
            });
        });
        vi.stubGlobal('fetch', fetcher);
        const { result, unmount } = renderHook(() => useAutomationApi());
        const pending = result.current.dryRun('a1', { respond: 'created' });
        await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
        unmount();
        await expect(pending).rejects.toThrow();
        expect(signal?.aborted).toBe(true);
        expect(fetcher).toHaveBeenCalledTimes(2);
    });
});
