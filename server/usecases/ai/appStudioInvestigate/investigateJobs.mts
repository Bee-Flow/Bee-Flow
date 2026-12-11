/**
 * The Investigate runs of App Studio AI steps, as jobs (appInvestigate.mts). In memory, per replica.
 *
 * An investigation takes minutes: longer than one request may stay open (the proxy's read time-out, the browser's
 * step deadline). So a step a browser runs answers at once with a job id, and the browser asks for the outcome
 * every few seconds (GET .../step/jobs/:jobId, routes/studioAppsRun.js); a caller without a browser (a background
 * job, a mailbox hook, app_run_action) awaits the same job in process.
 *
 * A job ends by itself, whatever the browser does:
 *   - at its limit (`limitMs`: the run's time limit, the hard-stop grace and the writer's calls, appInvestigate.mts)
 *     it is aborted and fails with the time-out outcome;
 *   - a followed job nobody asked about for ABANDON_MS (the tab was closed) is aborted and fails;
 *   - its work settling (done or failed) is the outcome.
 * Aborting reaches every model call of the run (the run's signal), so no work is left running.
 *
 * A finished job stays readable for FINISHED_TTL_MS, at most MAX_FINISHED of them; the oldest go first. Only a
 * followed job is listed: an awaited one has nobody to read it later.
 */

import { randomUUID } from 'node:crypto';

/** A step result ({ ok, result, notes } or a failure), the shape /step answers with. */
export type JobOutcome = Record<string, unknown> & { ok: boolean };

/** Who may read a job: the app, the action and the person whose click started it. */
export interface JobOwner { appId: string; actionId: string; viewerId: string | null }

export interface InvestigateJob extends JobOwner {
    id: string;
    startedAt: number;
    /** When the job is cut at the latest; null when no limit applies. */
    deadlineAt: number | null;
    state: 'running' | 'done';
    outcome: JobOutcome | null;
    done: Promise<JobOutcome>;
    /** Aborts every model call of the run. */
    controller: AbortController;
    lastSeenAt: number;
    finishedAt: number | null;
}

export interface JobTimers {
    now(): number;
    setTimer(fn: () => void, ms: number): unknown;
    clearTimer(handle: unknown): void;
}

export interface StartJob extends JobOwner {
    /** 0 = no limit. */
    limitMs: number;
    /** A browser follows the job (listed, abandoned without polls). */
    followed: boolean;
    work: (signal: AbortSignal) => Promise<JobOutcome>;
    /** The outcome of a job cut short: its limit passed, or nobody followed it any more. */
    cutShort: (why: 'limit' | 'abandoned') => Promise<JobOutcome> | JobOutcome;
    /** The outcome of work that threw. */
    failed: (error: unknown) => Promise<JobOutcome> | JobOutcome;
}

/** How long a followed job runs on without a poll (the browser asks every ~2 s). */
export const ABANDON_MS = 120_000;
const WATCH_MS = 15_000;
export const FINISHED_TTL_MS = 15 * 60_000;
export const MAX_FINISHED = 200;

const jobs = new Map<string, InvestigateJob>();

function realTimers(): JobTimers {
    return {
        now: Date.now,
        setTimer(fn, ms) {
            const t = setTimeout(fn, ms);
            t.unref?.();
            return t;
        },
        clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    };
}

/** Drop finished jobs past their TTL, then the oldest finished ones beyond MAX_FINISHED. */
function prune(now: number): void {
    const finished: InvestigateJob[] = [];
    for (const job of jobs.values()) {
        if (job.state !== 'done') continue;
        if (job.finishedAt !== null && now - job.finishedAt > FINISHED_TTL_MS) jobs.delete(job.id);
        else finished.push(job);
    }
    if (finished.length <= MAX_FINISHED) return;
    finished.sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
    for (const job of finished.slice(0, finished.length - MAX_FINISHED)) jobs.delete(job.id);
}

/** Start a job; its `done` settles with the outcome, never rejects. */
export function startJob(spec: StartJob, timers: JobTimers = realTimers()): InvestigateJob {
    const now = timers.now();
    prune(now);
    const controller = new AbortController();
    const job: InvestigateJob = {
        id: randomUUID(), appId: spec.appId, actionId: spec.actionId, viewerId: spec.viewerId,
        startedAt: now, deadlineAt: spec.limitMs > 0 ? now + spec.limitMs : null,
        state: 'running', outcome: null, done: Promise.resolve({ ok: false }), controller, lastSeenAt: now, finishedAt: null,
    };
    const handles: unknown[] = [];
    // Once cut, the cut-short outcome is the job's, whatever the aborted work answers after it.
    let cutOutcome: Promise<JobOutcome> | null = null;
    let cut: (why: 'limit' | 'abandoned') => void = () => {};
    const cutShort = new Promise<JobOutcome>((resolve) => {
        cut = (why) => {
            if (job.state === 'done' || cutOutcome) return;
            cutOutcome = Promise.resolve().then(() => spec.cutShort(why)).catch(() => ({ ok: false, error: 'The investigation was stopped.' }));
            resolve(cutOutcome);
            controller.abort(new Error(`investigate_${why}`));
        };
    });
    if (spec.limitMs > 0) handles.push(timers.setTimer(() => cut('limit'), spec.limitMs));
    if (spec.followed) {
        const watch = (): void => {
            if (job.state === 'done') return;
            if (timers.now() - job.lastSeenAt > ABANDON_MS) { cut('abandoned'); return; }
            handles.push(timers.setTimer(watch, WATCH_MS));
        };
        handles.push(timers.setTimer(watch, WATCH_MS));
    }
    const worked = Promise.resolve()
        .then(() => spec.work(controller.signal))
        .catch((e: unknown) => cutOutcome ?? spec.failed(e))
        .catch(() => ({ ok: false, error: 'The investigation failed.' }));
    job.done = Promise.race([worked, cutShort]).then((outcome) => cutOutcome ?? outcome).then((outcome) => {
        job.state = 'done';
        job.outcome = outcome;
        job.finishedAt = timers.now();
        for (const h of handles) timers.clearTimer(h);
        return outcome;
    });
    if (spec.followed) jobs.set(job.id, job);
    return job;
}

/** The job with this id when `owner` started it (same app, action and person); null otherwise. A read counts as a poll. */
export function jobFor(id: string, owner: JobOwner, timers: Pick<JobTimers, 'now'> = realTimers()): InvestigateJob | null {
    const now = timers.now();
    prune(now);
    const job = jobs.get(id);
    if (!job || job.appId !== owner.appId || job.actionId !== owner.actionId || job.viewerId !== owner.viewerId) return null;
    job.lastSeenAt = now;
    return job;
}

/** Jobs listed on this replica (tests). */
export function listedJobs(): number {
    return jobs.size;
}

/** Forget every job (tests). */
export function clearJobs(): void {
    for (const job of jobs.values()) if (job.state === 'running') job.controller.abort(new Error('investigate_cleared'));
    jobs.clear();
}
