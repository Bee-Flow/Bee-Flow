/**
 * How a load run ends when it fails or must wait (the run log keeps what this says, loadRun.mts runs it):
 *
 *   - our own refusals (the quota, the delete guard, a database source's) carry a sentence of ours
 *     with a code; the run log keeps both
 *   - a source that asks to wait (429, 503, Retry-After) puts the run back in the queue for that
 *     long, at most STUDIO_WH_MAX_ATTEMPTS times
 *   - anything else is `load_failed`, logged by its kind (never by its text: an exception's text can
 *     quote what the source sent, or the account it signed in with)
 */

import { createRequire } from 'node:module';

import { DatabaseReadError } from '../../core/sourceDatabases/postgresSourceClient.mts';
import type { ClaimedJob, RunCounts } from '../../stores/studioAppData/dataJobQueue.mts';
import type { JobAnswer } from './jobKinds.mts';
import { WarehouseQuotaError } from './quota.mts';
import { DeleteGuardError } from './reconcile.mts';
import { runLogError } from './runProblem.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

/** How often a run is claimed before it fails (STUDIO_WH_MAX_ATTEMPTS, default 5; 0: no limit). */
export function maxAttempts(): number {
    return envInt('STUDIO_WH_MAX_ATTEMPTS', 5, { min: 0 });
}

/** A failed run with its code and the sentence the run log keeps. */
export const fail = (errorCode: string, error: string, counts: RunCounts): JobAnswer => ({ status: 'failed', errorCode, error, ...counts });

/** A source that asked to wait (429, 503) puts the run back in the queue, at most STUDIO_WH_MAX_ATTEMPTS times. */
function waitAnswer(err: { status?: number; code?: string; retryAfterMs?: number }, job: ClaimedJob): JobAnswer | null {
    const max = maxAttempts();
    if (!(err?.status === 429 || err?.status === 503) || (max !== 0 && job.attempt >= max)) return null;
    const { backoffMinutes } = nodeRequire('../../core/scheduling/nextRun.js') as { backoffMinutes: (base: number, n: number) => number };
    const delayMs = typeof err.retryAfterMs === 'number' && err.retryAfterMs > 0 ? err.retryAfterMs : backoffMinutes(1, job.attempt) * 60_000;
    return { requeue: true, delayMs, errorCode: err.code || 'source_busy', error: 'The source asked to wait; the load goes on later.' };
}

export function failureOf(e: unknown, job: ClaimedJob, p: RunCounts): JobAnswer {
    // Our own refusals: their sentences hold counts and env names, never a value of the source.
    if (e instanceof WarehouseQuotaError || e instanceof DeleteGuardError) return fail(e.code, e.message, p);
    // A database source's refusals carry a sentence of ours (no driver text, no account): the run log keeps the code.
    if (e instanceof DatabaseReadError) return fail(e.code, runLogError(e.code, ''), p);
    const err = e as { status?: number; code?: string; message?: string; retryAfterMs?: number };
    const wait = waitAnswer(err, job);
    if (wait) return wait;
    // The run log keeps the code and a sentence of ours, never the exception's text (runLogError).
    if (Number.isInteger(err?.status) && typeof err.code === 'string') return fail(err.code, runLogError(err.code, err.message), p);
    // The code (or the kind of error) only: an exception's text can quote what the source sent.
    const kind = typeof err?.code === 'string' && err.code ? err.code : (e instanceof Error ? e.name : 'error');
    (nodeRequire('../../telemetry/log') as { warn: (...a: unknown[]) => void }).warn(`[warehouse] load ${job.jobId} failed (${kind}); the run ends as load_failed.`);
    return fail('load_failed', 'The load failed. Run it again; the rows loaded before this stay.', p);
}
