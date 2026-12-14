import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import useAutomationBuilderStream from './useAutomationBuilderStream';
import { authFetch } from '../utils/helpers';
import { asMock } from '@/test/mocks';

vi.mock('../utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));

/**
 * "Test step" on a step that takes long: a proxy in between (the Nextcloud
 * connector waits 60 s for response headers) cuts the request off with a 502,
 * while the run finishes on the server. The panel used to say "Bee Flow
 * service is temporarily unavailable" and mark the step failed; it waits for
 * the run instead and shows what it really did.
 */
const json = (body: unknown, { ok = true, status = 200 } = {}) => ({ ok, status, json: () => Promise.resolve(body) });

describe('useAutomationBuilderStream — Execute step after a dropped connection', () => {
    beforeEach(() => { asMock(authFetch).mockReset(); });

    it('a 502 from the proxy waits for the run and shows its result, not an error', async () => {
        const startedAt = new Date().toISOString();
        let key = '';
        const requests: string[] = [];
        let lookups = 0;
        asMock(authFetch).mockImplementation(async (url: string, init?: RequestInit) => {
            requests.push(url);
            if (url.includes('/steps/s2/run')) {
                key = JSON.parse(String(init?.body)).startRequestId;
                return json({ error: 'Bee Flow service is temporarily unavailable.' }, { ok: false, status: 502 });
            }
            if (url.endsWith(`/a1/run-start?startRequestId=${key}`)) {
                return json({ startRequestId: key, runId: ++lookups === 1 ? null : 'run-9' });
            }
            if (url.endsWith('/runs/run-9')) return json({ run: { id: 'run-9', status: 'success', startedAt } });
            if (url.includes('/runs/run-9/steps')) return json({ steps: [{ stepId: 's2', status: 'success', output: { messages: 'ok' } }] });
            return json({});
        });
        const { result } = renderHook(() => useAutomationBuilderStream({ automationId: 'a1' }));
        let out;
        await act(async () => { out = await result.current.executeStep('s2'); });
        expect(out).toMatchObject({ kind: 'settled', run: { id: 'run-9' } });
        expect(key).toMatch(/^[0-9a-f-]{36}$/);
        expect(lookups).toBe(2);
        expect(requests.filter(url => url.includes('/steps/s2/run'))).toHaveLength(1);
        expect(requests.some(url => url.includes('/runs?'))).toBe(false);
        expect(result.current.state.error).toBeNull();
        const row = result.current.state.steps.find(s => s.stepId === 's2');
        expect(row!.status).toBe('success');
        expect(result.current.state.executingStepId).toBeNull();
    });

    it('stops on lost access without retries or inferring an outcome from the newest run', async () => {
        let lookups = 0;
        asMock(authFetch).mockImplementation(async (url: string) => {
            if (url.includes('/steps/s2/run')) return json({ error: 'gateway' }, { ok: false, status: 502 });
            if (url.includes('/run-start?')) lookups++;
            return json({}, { ok: false, status: 403 });
        });
        const { result } = renderHook(() => useAutomationBuilderStream({ automationId: 'a1' }));
        await act(async () => { await result.current.executeStep('s2'); });
        expect(result.current.state.error).toMatch(/check run history/i);
        expect(result.current.state.executingStepId).toBeNull();
        expect(lookups).toBe(1);
    });

    it('ignores an unrelated concurrent run, even a fresh one or a stale receipt', async () => {
        const paths: string[] = [];
        asMock(authFetch).mockImplementation(async (url: string) => {
            paths.push(url);
            if (url.includes('/steps/s2/run')) throw new TypeError('Failed to fetch');
            if (url.includes('/run-start?')) return json({ startRequestId: 'someone-else', runId: 'other' });
            return json({ runs: [{ id: 'other', status: 'success', startedAt: new Date().toISOString() }] });
        });
        const { result } = renderHook(() => useAutomationBuilderStream({ automationId: 'a1' }));
        await act(async () => { await result.current.executeStep('s2'); });
        expect(result.current.state.error).toMatch(/check run history/i);
        expect(paths.some(path => path.includes('/runs?') || path.includes('/runs/other'))).toBe(false);
        expect(result.current.state.dryRun).toBeNull();
    });
});
