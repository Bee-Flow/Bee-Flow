import { afterEach, describe, expect, it, vi } from 'vitest';
import { postWhenAdmitted } from './stepAdmission';
import { newRunTrack } from './runEnd';
import type { RunnerContext } from './runnerContext';
import type { SeqState } from './serverSteps';

function harness() {
    const setEntry = vi.fn();
    const ctx = { alive: { current: true }, setEntry } as unknown as RunnerContext;
    const run = newRunTrack();
    const st = { actionId: 'batch', run } as SeqState;
    const post = vi.fn<(ms: number) => Promise<Response>>().mockImplementation(async () => Response.json({ result: 'ok' }));
    return { ctx, setEntry, run, post, send: (deadlineMs = 180000) => postWhenAdmitted(ctx, { st, stepIndex: 3, deadlineMs, post }) };
}

const denial = (extra = {}, delay = '60') => Response.json({ code: 'rate_limited', beforeExecution: true, daily: false, retryable: true, ...extra },
    { status: 429, headers: { 'Retry-After': delay } });

describe('step admission', () => {
    afterEach(() => vi.useRealTimers());
    it('retries the refused step only, in the same click and within the original time limit', async () => {
        vi.useFakeTimers();
        const { send, post, setEntry, run } = harness();
        post.mockResolvedValueOnce(denial());
        const promise = send();
        await vi.advanceTimersByTimeAsync(59999);
        expect(post).toHaveBeenCalledTimes(1);
        expect(setEntry).toHaveBeenCalledWith('batch', expect.objectContaining({ progress: expect.objectContaining({ waiting: 'budget', stepIndex: 3 }) }));
        await vi.advanceTimersByTimeAsync(1);
        expect((await promise).payload).toEqual({ result: 'ok' });
        expect(post).toHaveBeenLastCalledWith(120000);
        expect(run.handled).toBe(true);
        expect(run.budgetWaitMs).toBe(60000);
    });
    it('stops when the page unmounts while waiting', async () => {
        vi.useFakeTimers();
        const { ctx, send, post } = harness();
        post.mockResolvedValueOnce(denial());
        const pending = send();
        await vi.advanceTimersByTimeAsync(1000);
        Object.assign(ctx.alive, { current: false });
        await vi.advanceTimersByTimeAsync(60000);
        expect((await pending).res.status).toBe(429);
        expect(post).toHaveBeenCalledTimes(1);
    });
    it('never retries a hard limit, a provider response, an excessive wait or an ambiguous write', async () => {
        const { send, post, run } = harness();
        for (const response of [denial({ daily: true }), denial({ beforeExecution: false }), denial({ retryable: false }),
            denial({}, '121'), denial({}, 'NaN'), new Response(null, { status: 429 })]) {
            post.mockResolvedValueOnce(response);
            expect((await send()).res.status).toBe(429);
        }
        run.budgetWaitMs = 90000;
        post.mockResolvedValueOnce(denial());
        expect((await send()).res.status).toBe(429);
        run.budgetWaitMs = 0;
        post.mockResolvedValueOnce(denial());
        expect((await send(3000)).res.status).toBe(429);
        post.mockRejectedValueOnce(new Error('connection lost'));
        await expect(send()).rejects.toThrow('connection lost');
        expect(post).toHaveBeenCalledTimes(9);
    });
});
