import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { partial } from '@/test/mocks';
import { CANCELLED } from './core';
import { StepFailure, dispatchServerStep, type SeqState } from './serverSteps';
import type { RunnerContext } from './runnerContext';

/**
 * A server step that the server runs as a job (an Investigate AI step answers /step with `pending`): the runtime
 * polls the job's status route with short GETs until it is done, then reads the answer like a /step answer.
 * The network seam is the global fetch; fake timers carry the polling interval.
 */

const tr = (_key: string, fallback?: string) => fallback ?? '';
const STEP = '/api/studio-apps/app1/actions/act1/step';
const JOB = `${STEP}/jobs/job-1`;
const PENDING = { ok: true, result: null, pending: { kind: 'investigate', jobId: 'job-1', deadlineAt: 10, waitMs: 120_000 } };

function context(alive = { current: true }): RunnerContext {
    return partial<RunnerContext>({ appId: 'app1', draft: false, tr, alive });
}

const state = (): SeqState => partial<SeqState>({ actionId: 'act1', formValues: {}, vars: {} });
const pathOf = (call: RecordedCall) => new URL(call.url, 'http://localhost').pathname;

/** Answer each request with the next answer in line; a function answer may throw (a dropped connection). */
function answers(...queue: Array<Response | (() => Response)>): RecordedCall[] {
    return stubRecordingFetch(() => {
        const next = queue.shift();
        if (!next) throw new Error('no answer left');
        return typeof next === 'function' ? next() : next;
    });
}

type Outcome = { value?: unknown; error?: unknown };

/** The step's settled outcome, without an unhandled rejection while the timers run. */
const settle = (pending: Promise<unknown>): Promise<Outcome> => pending.then((value) => ({ value }), (error: unknown) => ({ error }));

/** Run the step to its end, letting every poll interval pass at once. */
async function runStep(ctx: RunnerContext, index: number): Promise<Outcome> {
    const outcome = settle(dispatchServerStep(ctx, index, state()));
    await vi.runAllTimersAsync();
    return outcome;
}

describe('dispatchServerStep — a step job', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

    it('polls the job until it is done and returns the step result', async () => {
        const calls = answers(
            jsonResponse(PENDING),
            jsonResponse({ status: 'running', deadlineAt: 10 }),
            jsonResponse({ status: 'done', ok: true, result: { text: 'found it', sources: [] } }),
        );
        const { value } = await runStep(context(), 2);
        expect(value).toEqual({ text: 'found it', sources: [] });
        expect(calls.map(pathOf)).toEqual([STEP, JOB, JOB]);
        expect(calls.map((c) => c.method)).toEqual(['POST', 'GET', 'GET']);
    });

    it('a job that failed throws the step failure with its code', async () => {
        answers(
            jsonResponse(PENDING),
            jsonResponse({ status: 'done', ok: false, error: 'This app is already investigating.', code: 'research_busy', retryable: true }),
        );
        const { error } = await runStep(context(), 2);
        expect(error).toBeInstanceOf(StepFailure);
        expect((error as StepFailure).message).toBe('This app is already investigating.');
        expect((error as StepFailure).code).toBe('research_busy');
    });

    it('a dropped poll is tried again; a job the server no longer knows fails the step', async () => {
        const calls = answers(
            jsonResponse(PENDING),
            () => { throw new TypeError('Failed to fetch'); },
            jsonResponse({ error: 'busy' }, 503),
            jsonResponse({ error: 'Job not found' }, 404),
        );
        const { error } = await runStep(context(), 2);
        expect((error as StepFailure).code).toBe('step_job_lost');
        expect(calls).toHaveLength(4);
    });

    it('leaving the app stops the polling', async () => {
        const alive = { current: true };
        const calls = answers(jsonResponse(PENDING));
        const outcome = settle(dispatchServerStep(context(alive), 2, state()));
        alive.current = false;
        await vi.runAllTimersAsync();
        expect((await outcome).error).toBe(CANCELLED);
        expect(calls).toHaveLength(1);
    });

    it('a plain step answer is returned as before, without a poll', async () => {
        const calls = answers(jsonResponse({ ok: true, result: { id: 'rec_1' } }));
        const { value } = await runStep(context(), 0);
        expect(value).toEqual({ id: 'rec_1' });
        expect(calls).toHaveLength(1);
    });
});
