/**
 * Optional receipts for a signed-in, locked background job. Keep only the
 * newest cursor, in the same private state as a durable wait. Persist intent
 * before crossing the executor boundary. A worker lost during a write or an
 * external call leaves that intent for review and cannot cause automatic
 * replay, even when the provider does not implement idempotency keys.
 */
import type { Job } from './backgroundRunJob.mts';
import { actionsSnapshot, pausedRecord } from './backgroundRunDurable.mts';
import { checkpointState } from './backgroundRunCheckpointState.mts';
import { limitLabel } from './backgroundRunPolicy.mts';
import { snapshotWalk } from './sequenceWalkPause.mts';
import { writtenVars } from './backgroundRunParts.mts';
import type { Obj, Step, StepResult } from './sequenceWalkTypes.mts';

export function tracked(job: Job): boolean {
    return job.action.recoverable === true && !job.input.unattended;
}

const uncertain: StepResult = {
    ok: false, code: 'checkpoint_unknown', retryable: false,
    error: 'Could not verify the last step. Check its result before starting another operation.',
};

function receipt(job: Job, path: string) {
    const { input, w } = job;
    const run = {
        role: input.role, activeMs: job.activeMs + job.deps.now() - job.startedAt,
        written: [...new Set([...job.written, ...Object.keys(writtenVars(job.initialVars, w.vars))])],
    };
    job.checkpointActions ??= actionsSnapshot(job.actions, input.actionId);
    const kept = { walk: snapshotWalk(w, path), actions: job.checkpointActions };
    return pausedRecord(kept, run, { timeoutResult: null }, { expire: false });
}

async function persist(job: Job, state: Obj): Promise<boolean> {
    const store = job.deps.store();
    if (await store.checkpoint(job.jobId, job.resumeSeq, { ...state, recoveryMaxMs: job.limits.maxPauseMs })) return true;
    job.cancelled = await store.cancelRequested(job.jobId);
    job.lostStep = !job.cancelled;
    return false;
}

/** Preserve a later edit to an item read earlier in a long loop. Other targets can bind expectedUpdatedAt explicitly. */
export function versionedStep(job: Job, step: Step): Step {
    const item = job.w.item as Obj | null;
    const id = step.recordId as Obj | null;
    if (!tracked(job) || step.kind !== 'update_record' || step.expectedUpdatedAt !== undefined ||
        id?.kind !== 'formula' || id.expr !== 'item.id' || typeof item?.updated_at !== 'string' || !item.updated_at) return step;
    return { ...step, expectedUpdatedAt: { kind: 'static', value: item.updated_at } };
}

export async function executeWithReceipt(job: Job, path: string, run: () => Promise<StepResult>): Promise<StepResult> {
    if (!tracked(job)) return run();
    if (job.lostStep || job.cancelled) return uncertain;
    const { limits, deps } = job;
    try {
        // The walker is stopped at this step until the executor returns. Snapshot it once.
        const record = receipt(job, path);
        if (!await checkpointState(record, limits)) {
            return {
                ok: false, code: 'pause_state_too_large', retryable: false,
                error: `The recovery state is too large (${limitLabel(limits, 'pauseStateMaxBytes')}). Keep IDs instead of large results in variables or process fewer rows at a time.`,
            };
        }
        if (!await persist(job, { checkpoint: 'pending' })) return uncertain;
        const res = await run();
        // An ordinary pause takes over the row. Explicit failures can be
        // handled by try/onError, but never retry an uncertain effect here.
        if (res.pause || !res.ok) return { ...res, retryable: false };
        record.run.activeMs = job.activeMs + deps.now() - job.startedAt;
        record.wake.timeoutResult = res.result ?? null;
        const saved = await checkpointState(record, limits);
        if (saved && await persist(job, saved)) return res;
    } catch {
        // Lost storage or executor acknowledgement. Do not copy the provider
        // error, which may contain a request or result, into a generic log.
    }
    job.lostStep = !job.cancelled;
    return uncertain;
}
