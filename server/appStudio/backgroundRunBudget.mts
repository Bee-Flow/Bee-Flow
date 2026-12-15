/** Admission, cancellation and progress while a background step waits for capacity. */
import { currentStepTrace, pushTraceEvent } from './runLog/runTrace.mts';
import type { Step, StepResult } from './sequenceWalk.mts';
import type { Job } from './backgroundRunJob.mts';

const PROGRESS_EVERY_MS = 1000;
const CANCEL_POLL_MS = 1000;
export const CANCELLED = 'The run was cancelled.';

export async function writeProgress(job: Job, force: boolean): Promise<void> {
    const now = job.deps.now();
    if (!force && now - job.lastWrite < PROGRESS_EVERY_MS) return;
    job.lastWrite = now;
    try { await job.deps.store().updateProgress(job.jobId, { ...job.progress }, job.resumeSeq); } catch { /* progress is best effort */ }
}

/** Before a step: was a cancel asked? The row's flag is read at most once a second (another instance may have set it). */
export async function readCancel(job: Job): Promise<void> {
    if (job.cancelled) return;
    const now = job.deps.now();
    if (job.lastCancelPoll && now - job.lastCancelPoll < CANCEL_POLL_MS) return;
    job.lastCancelPoll = now || 1;
    try { if (await job.deps.store().cancelRequested(job.jobId)) job.cancelled = true; } catch { /* a missed read is made up for at the next step */ }
}

async function waitForBudget(job: Job, until: number, isShuttingDown: () => boolean) {
    job.progress.waiting = 'budget';
    job.progress.retryAt = until;
    try {
        await writeProgress(job, true);
        while (job.deps.now() < until && !job.cancelled && !isShuttingDown()) {
            await job.deps.sleep(Math.min(until - job.deps.now(), 10_000));
            await readCancel(job);
        }
    } finally {
        job.progress.waiting = null;
        delete job.progress.retryAt;
        await writeProgress(job, true);
    }
}

/** Charge the budgets of a step; a full per-minute bucket is waited out within the run's deadline. */
export async function chargeBudgets(job: Job, step: Step, isShuttingDown: () => boolean): Promise<StepResult | null> {
    const { deps, input } = job;
    const key = `${input.viewer.id}:${input.app.id}`;
    for (const budget of deps.budgetsFor(String(step.kind), step)) {
        if (!budget.limiter || typeof budget.limiter.take !== 'function') continue;
        for (;;) {
            if (isShuttingDown()) return { ok: false, error: 'The server is restarting.', code: 'shutting_down', retryable: false };
            const got = await budget.limiter.take(key);
            if (got.ok) break;
            const trace = currentStepTrace();
            if (trace) pushTraceEvent(trace, { type: 'budget', limiter: budget.name, correlationId: job.jobId,
                retryAfterSecs: got.retryAfterSecs, daily: budget.daily });
            if (budget.daily) {
                return { ok: false, error: `The daily e-mail limit of this app is reached (${budget.name}). Try again tomorrow.`, code: 'rate_limited', retryable: false };
            }
            const waitMs = got.retryAfterSecs * 1000;
            if (job.deadline && deps.now() + waitMs >= job.deadline) {
                return { ok: false, error: `The step budget (${budget.name}) stayed full until the run's time limit.`, code: 'rate_limited', retryable: false };
            }
            await waitForBudget(job, deps.now() + waitMs, isShuttingDown);
            if (job.cancelled || (job.deadline && deps.now() >= job.deadline)) {
                return { ok: false, error: job.cancelled ? CANCELLED : 'The run reached its time limit.', code: 'run_limit', retryable: false };
            }
        }
    }
    return null;
}
