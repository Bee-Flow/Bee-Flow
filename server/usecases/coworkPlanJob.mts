/**
 * Making the steps of an item and the test that follows, as a JOB (stores/coworkPlanJobs.mts): it outlives the request
 * that started it, its state is kept, and whoever opens the item finds it again (GET /:id/plan and the item, `planJob`).
 * Working out a change its owner asked for (./coworkProposals.mts) is one too.
 *
 *   - START is idempotent: while one runs, a second start is that one. Only a making from other instructions than the
 *     saved ones takes over from the running one.
 *   - The job says it is alive every few seconds, and hears there that its owner stopped it (on whichever server that
 *     was asked) or that another took over. A job whose server stopped is closed as interrupted by the next read, the
 *     next start or the sweep (core/cowork/coworkRunner.js).
 *   - A task that waits for its steps hears how it ended (./coworkSetup.mts).
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { madeFromOther, type BriefItem } from '../core/cowork/plan/planBrief.mts';
import { AI_UNAVAILABLE_TEXT, isAiUnavailable } from '../core/cowork/aiUnavailable.mts';
import type { CoworkPlanJobs, JobEnd, PlanJob, PlanJobKind, PlanJobPhase, PlanJobProgress, PlanJobStep, PlanJobTestStep } from '../stores/coworkPlanJobs.mts';
import { coworkPlanJobs } from '../stores/coworkPlanJobs.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log.js') as { error: (m: string) => void };
const { bestEffort } = nodeRequire('../utils/bestEffort.js') as { bestEffort: (label: string, err: unknown) => void };
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

export const BEAT_EVERY_MS = 5_000;
/** How often a job that runs on another server is read again while someone follows it. */
export const FOLLOW_EVERY_MS = 1_000;
/** The whole job, its tests included. */
export const JOB_MAX_MS = 20 * 60_000;

interface Item extends BriefItem { id: string; userId: string; planAutomationId?: string | null }

/** What the page is told while it goes on (./coworkPlanner.mts PlannerProgress, and a change's replay). */
export type JobProgress =
    | { phase: 'thinking'; round: number }
    | { phase: 'drafted'; round: number; steps: PlanJobStep[] }
    | { phase: 'saving' }
    | { phase: 'trying'; round: number; step?: PlanJobTestStep }
    | { phase: 'repairing'; round: number }
    | { phase: 'replaying' };

/** What the work of a job is handed. */
export interface JobHandle {
    jobId: string;
    /** Aborts when its owner stopped it, another job took over, or it took too long. */
    signal: AbortSignal;
    onProgress: (progress: JobProgress) => void;
    onAttached: (automationId: string) => void;
    onTryId: (tryId: string) => void;
}

export interface JobDeps {
    jobs: Pick<CoworkPlanJobs, 'claim' | 'beat' | 'setProgress' | 'note' | 'finish' | 'getJob'>;
    /** Stop a run of the automation engine (the test that is on the go). */
    cancelRun: (runId: string) => Promise<unknown>;
    beatEveryMs?: number;
    followEveryMs?: number;
    maxMs?: number;
}

export function jobDeps(): JobDeps {
    return {
        jobs: coworkPlanJobs(),
        cancelRun: (runId) => (nodeRequire('../core/automationRunner/cancellation.js') as { requestCancel: (id: string) => Promise<unknown> }).requestCancel(runId),
    };
}

export interface StartInput {
    item: Item;
    kind: PlanJobKind;
    briefHash: string | null;
    work: (handle: JobHandle) => Promise<{ summary?: string | null }>;
    /** Hears every word from the first one, when the job runs here. */
    onProgress?: (progress: JobProgress) => void;
    /** It ended without its work done: the error, the steps it had stored by then, and whether its owner stopped it. */
    onFailed?: (ended: { err: unknown; automationId: string | null; stopped: boolean }) => Promise<unknown>;
}

class JobStopped extends Error {
    readonly code = 'stopped';
    constructor() { super('You stopped this.'); this.name = 'JobStopped'; }
}
class JobTakenOver extends Error {
    constructor() { super('Another making of the steps took over.'); this.name = 'JobTakenOver'; }
}

interface Running { listeners: Set<(p: JobProgress) => void>; done: Promise<void>; stop: () => void }
/** The jobs this process runs: who follows them here hears every word at once. */
const local = new Map<string, Running>();

const FAILED: Readonly<Record<PlanJobKind, { error: string; code: string }>> = {
    make: { error: 'The plan could not be made. Try again in a moment.', code: 'cowork_planner_failed' },
    change: { error: 'Bee could not work out this change. Try again in a moment.', code: 'cowork_change_failed' },
};

/** What a failed job tells the page: the sentence of a refusal meant for the owner, else one fixed sentence. */
export function failureOf(err: unknown, kind: PlanJobKind = 'make'): { error: string; code: string } {
    const e = (err && typeof err === 'object' ? err : {}) as { status?: unknown; code?: unknown; message?: unknown; name?: unknown };
    const said = typeof e.code === 'string' && typeof e.message === 'string' ? { error: e.message, code: e.code } : null;
    if (said && ((typeof e.status === 'number' && e.status < 500) || said.code === 'cowork_planner_timeout' || said.code === 'cowork_amend_timeout' || said.code === 'stopped')) return said;
    if (isAiUnavailable(err)) return { error: AI_UNAVAILABLE_TEXT, code: 'ai_unavailable' };
    return FAILED[kind];
}

/** The job's state as it goes: the last steps of the draft and the step its test is at, written one after another. */
function progressWriter(scheduleId: string, jobId: string, deps: JobDeps) {
    let at: PlanJobProgress = { round: 0, steps: [], step: null };
    let queue: Promise<unknown> = Promise.resolve();
    return {
        write(p: JobProgress) {
            at = {
                round: 'round' in p ? p.round : at.round,
                steps: p.phase === 'drafted' ? p.steps : at.steps,
                step: p.phase === 'trying' ? p.step ?? null : null,
            };
            const now = at;
            queue = queue.then(() => deps.jobs.setProgress(scheduleId, jobId, p.phase as PlanJobPhase, now)).catch((e: unknown) => bestEffort('usecases/coworkPlanJob:progress', e));
        },
        note(what: { automationId?: string; tryId?: string }) {
            queue = queue.then(() => deps.jobs.note(scheduleId, jobId, what)).catch((e: unknown) => bestEffort('usecases/coworkPlanJob:note', e));
        },
        settled: () => queue,
    };
}

/** Say that it is alive, and stop it when its owner did or another took over. Answers how to stop saying so. */
function keepAlive(job: PlanJob, control: AbortController, deps: JobDeps): () => void {
    const beat = async () => {
        const heard = await deps.jobs.beat(job.scheduleId, job.jobId);
        if (!heard.ours || heard.stop) control.abort(heard.ours ? new JobStopped() : new JobTakenOver());
    };
    const tick = () => { beat().catch((e: unknown) => bestEffort('usecases/coworkPlanJob:beat', e)); };
    const timer = setInterval(tick, deps.beatEveryMs ?? BEAT_EVERY_MS);
    const limit = setTimeout(() => control.abort(new HttpError(504, 'cowork_planner_timeout', 'Making the plan took too long. Try again, or write a shorter brief.')), deps.maxMs ?? JOB_MAX_MS);
    for (const t of [timer, limit]) t.unref?.();
    return () => { clearInterval(timer); clearTimeout(limit); };
}

/** How a job that threw ended. */
function endOf(err: unknown, job: PlanJob): JobEnd {
    const { error, code } = failureOf(err, job.kind);
    if (code === FAILED[job.kind].code) log.error(`[CoworkPlanner] ${job.scheduleId}: ${(err as Error)?.message}`);
    return { status: code === 'stopped' ? 'stopped' : 'failed', errorCode: code, errorText: error };
}

/** The work's own end, once Stop already ended the job: nothing is left to say about it. */
const settledAfterStop = (): void => undefined;

/** Rejects with the reason the signal aborts with. */
function abortOf(signal: AbortSignal): Promise<never> {
    return new Promise((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
}

/** Run the job to its end, and keep how it ended. Never throws. */
async function run(job: PlanJob, input: StartInput, listeners: Set<(p: JobProgress) => void>, control: AbortController, deps: JobDeps): Promise<void> {
    const writer = progressWriter(job.scheduleId, job.jobId, deps);
    let automationId: string | null = null;
    let tryId: string | null = null;
    const quiet = keepAlive(job, control, deps);
    // The test that is on the go ends with the job.
    control.signal.addEventListener('abort', () => { if (tryId) void deps.cancelRun(tryId); }, { once: true });
    try {
        const work = input.work({
            jobId: job.jobId, signal: control.signal,
            onProgress: (p) => { writer.write(p); for (const tell of listeners) tell(p); },
            onAttached: (id) => { automationId = id; writer.note({ automationId: id }); },
            onTryId: (id) => { tryId = id; writer.note({ tryId: id }); },
        });
        // Stop ends the job at once: a model call that does not hear the signal may take minutes more, and its owner
        // waits for none of it. What the work still does after that stores nothing (draftWithin, and propose after
        // its replay, check the signal).
        work.catch(settledAfterStop);
        const done = await Promise.race([work, abortOf(control.signal)]);
        await writer.settled();
        await deps.jobs.finish(job.scheduleId, job.jobId, { status: 'done', summary: done.summary ?? null });
    } catch (caught) {
        const err = control.signal.aborted ? control.signal.reason : caught;
        await writer.settled();
        // One that another took over says nothing about the item any more.
        if (err instanceof JobTakenOver) return;
        const end = endOf(err, job);
        if (await deps.jobs.finish(job.scheduleId, job.jobId, end)) await input.onFailed?.({ err, automationId, stopped: end.status === 'stopped' });
    } finally {
        quiet();
    }
}

/** Start the job, or find the one that is running already (`started` false). The job goes on by itself. */
export async function startJob(input: StartInput, deps: JobDeps = jobDeps()): Promise<{ job: PlanJob; started: boolean }> {
    const job = await deps.jobs.claim({ scheduleId: input.item.id, jobId: randomUUID(), kind: input.kind, briefHash: input.briefHash });
    if (!job) {
        const running = await deps.jobs.getJob(input.item.id);
        if (!running) throw new HttpError(409, 'cowork_plan_refused', 'Bee is busy with this assignment. Try again in a moment.');
        return { job: running, started: false };
    }
    const listeners = new Set<(p: JobProgress) => void>(input.onProgress ? [input.onProgress] : []);
    const control = new AbortController();
    const done = run(job, input, listeners, control, deps)
        .catch((e: unknown) => bestEffort('usecases/coworkPlanJob:run', e))
        .finally(() => { local.delete(job.jobId); });
    local.set(job.jobId, { listeners, done, stop: () => control.abort(new JobStopped()) });
    return { job, started: true };
}

/** What the state of a job that runs elsewhere says, as the words it was told in. */
function wordsOf(job: PlanJob, told: { steps: string; at: string }): JobProgress[] {
    const out: JobProgress[] = [];
    const { round, steps, step } = job.progress;
    const drawn = JSON.stringify(steps);
    if (steps.length > 0 && drawn !== told.steps) out.push({ phase: 'drafted', round, steps });
    const at = `${job.phase}:${round}:${step?.id ?? ''}`;
    if (at !== told.at && job.phase && job.phase !== 'drafted') out.push(job.phase === 'trying' ? { phase: 'trying', round, ...(step ? { step } : {}) } : { phase: job.phase, round } as JobProgress);
    Object.assign(told, { steps: drawn, at });
    return out;
}

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); });

/** Hear a job that runs here until it is over or the caller leaves. */
async function hear(job: Running, onProgress: ((p: JobProgress) => void) | undefined, signal: AbortSignal | null | undefined): Promise<void> {
    if (onProgress) job.listeners.add(onProgress);
    const left = new Promise<void>((resolve) => { signal?.addEventListener('abort', () => resolve(), { once: true }); });
    await Promise.race(signal ? [job.done, left] : [job.done]);
    if (onProgress) job.listeners.delete(onProgress);
}

/** Follow a job until it is over or the caller leaves; answers it as it then is (null: it is gone). */
export async function followJob(scheduleId: string, jobId: string, { onProgress, signal }: { onProgress?: (p: JobProgress) => void; signal?: AbortSignal | null } = {}, deps: JobDeps = jobDeps()): Promise<PlanJob | null> {
    const here = local.get(jobId);
    if (here) {
        await hear(here, onProgress, signal);
        return deps.jobs.getJob(scheduleId);
    }
    const told = { steps: '', at: '' };
    for (;;) {
        const job = await deps.jobs.getJob(scheduleId);
        if (!job || job.jobId !== jobId || signal?.aborted) return job;
        for (const word of wordsOf(job, told)) onProgress?.(word);
        if (job.status !== 'running') return job;
        await pause(deps.followEveryMs ?? FOLLOW_EVERY_MS);
    }
}

/** A job that runs in this process stops at once; one elsewhere hears it on its next word (stores/coworkPlanJobs.mts requestStop). */
export const stopLocalJob = (jobId: string): void => { local.get(jobId)?.stop(); };

/** Run a job that was started here to its end: for a caller that waits for it. */
export const jobDone = async (jobId: string): Promise<void> => { await local.get(jobId)?.done; };

/** A job as its owner reads it (GET /:id/plan `job`, and the item's `planJob`). */
export interface PlanJobView {
    id: string;
    kind: PlanJobKind;
    status: PlanJob['status'];
    phase: PlanJob['phase'];
    round: number;
    /** The steps of the draft so far. */
    steps: PlanJobStep[];
    /** The step its test is at. */
    step: PlanJobTestStep | null;
    /** The test it started last: GET /:id/plan/try/:tryId follows it step by step. */
    tryId: string | null;
    startedAt: string;
    finishedAt: string | null;
    /** Why it ended without its work done: a code ('interrupted': its server stopped; 'stopped': its owner did), and a sentence. */
    errorCode: string | null;
    error: string | null;
    summary: string | null;
    /** It is made from other instructions than the ones saved now: what comes out of it cannot be approved. */
    stale: boolean;
}

const INTERRUPTED_TEXT = 'Making the steps was cut off because the server restarted. Make them again.';

export function jobViewOf(job: PlanJob | null | undefined, item: BriefItem): PlanJobView | null {
    if (!job) return null;
    const running = job.status === 'running';
    return {
        id: job.jobId, kind: job.kind, status: job.status, phase: running ? job.phase : null, round: job.progress.round,
        steps: job.progress.steps, step: running ? job.progress.step : null, tryId: job.tryId, startedAt: job.startedAt, finishedAt: job.finishedAt,
        errorCode: job.errorCode, error: job.errorText ?? (job.errorCode === 'interrupted' ? INTERRUPTED_TEXT : null), summary: job.summary,
        stale: job.kind === 'make' && madeFromOther(item, job.briefHash),
    };
}

/** Is something of the item's steps being made right now? */
export const isMaking = (job: Pick<PlanJob, 'status'> | Pick<PlanJobView, 'status'> | null | undefined): boolean => job?.status === 'running';
