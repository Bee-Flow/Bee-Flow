/**
 * "Stop": end what is on the go for an item (routes/cowork.js POST /:id/stop, which checked the item is the caller's).
 * In the order its owner sees it: the making of its steps (and the test in it), a test of them, a run of it.
 *
 *   - What runs in this process ends at once; what runs on another server hears it from the database within seconds
 *     (stores/coworkPlanJobs.mts, core/cowork/runHeartbeat.mts); a run of fixed steps, and a test, is cancelled in the
 *     automation engine.
 *   - A run whose server is gone has nothing to stop: it is closed here, and the item is free again.
 *   - What its owner stopped is no failure (stores/coworkRunCodes.mts).
 */

import { createRequire } from 'node:module';
import { stopLiveRun } from '../core/cowork/runDeadline.mts';
import { isRunning, type RunState } from '../core/cowork/runState.mts';
import { coworkPlanJobs, type CoworkPlanJobs } from '../stores/coworkPlanJobs.mts';
import type { CoworkPlanTries } from '../stores/coworkPlanTries.mts';
import type { OpenRun } from '../stores/coworkRunLive.mts';
import { stopLocalJob } from './coworkPlanJob.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

export interface StopDeps {
    jobs: Pick<CoworkPlanJobs, 'requestStop'>;
    tries: Pick<CoworkPlanTries, 'getPlanTry' | 'closePlanTry'>;
    requestStop: (scheduleId: string) => Promise<OpenRun[]>;
    releaseSilent: (scheduleId: string) => Promise<number>;
    stopLocal: (scheduleId: string) => boolean;
    /** Cancel a run of the automation engine: its journey's leg that runs now. */
    cancelRun: (runId: string) => Promise<unknown>;
}

export function stopDeps(): StopDeps {
    // Without an extension: the route tests swap the store under exactly this request string.
    const store = () => nodeRequire('../stores/coworkStore') as Pick<StopDeps, 'requestStop' | 'releaseSilent'>;
    return {
        jobs: coworkPlanJobs(),
        tries: (nodeRequire('../stores/coworkPlanTries.mts') as typeof import('../stores/coworkPlanTries.mts')).coworkPlanTries(),
        requestStop: (id) => store().requestStop(id),
        releaseSilent: (id) => store().releaseSilent(id),
        stopLocal: stopLiveRun,
        cancelRun: (id) => (nodeRequire('../core/automationRunner/cancellation.js') as { requestCancel: (runId: string) => Promise<unknown> }).requestCancel(id),
    };
}

export interface Stopped { stopped: true; what: 'making' | 'test' | 'run' }

/** The test of its steps that is on the go, stopped; false when none is. */
async function stopTest(itemId: string, deps: StopDeps): Promise<boolean> {
    const record = await deps.tries.getPlanTry(itemId);
    if (record?.status !== 'running') return false;
    if (record.tryId) await deps.cancelRun(record.tryId);
    await deps.tries.closePlanTry(itemId, record.tryId, { status: 'untried', summary: null, problems: ['You stopped the test.'] });
    return true;
}

/** Its runs that are on the go, stopped; false when none is. */
async function stopRuns(item: RunState & { id: string }, deps: StopDeps): Promise<boolean> {
    const open = await deps.requestStop(item.id);
    const here = deps.stopLocal(item.id);
    if (open.length === 0 || open.some((r) => r.silent)) await deps.releaseSilent(item.id);
    for (const run of open) if (run.automationRunId && !run.silent) await deps.cancelRun(run.automationRunId);
    return here || open.length > 0 || isRunning(item);
}

export async function stopWork(item: RunState & { id: string }, deps: StopDeps = stopDeps()): Promise<Stopped> {
    const job = await deps.jobs.requestStop(item.id);
    if (job) {
        stopLocalJob(job.jobId);
        return { stopped: true, what: 'making' };
    }
    // A run first: a test of changed steps can be on the go beside it, and Stop is on the run's own row then.
    if (isRunning(item) && await stopRuns(item, deps)) return { stopped: true, what: 'run' };
    if (await stopTest(item.id, deps)) return { stopped: true, what: 'test' };
    if (await stopRuns(item, deps)) return { stopped: true, what: 'run' };
    throw new HttpError(409, 'cowork_not_running', 'Nothing of this assignment is running now.');
}
