/**
 * The register of data job kinds: what the worker (jobs/studioAppDataJobs.mts, through
 * dataJobs.mts) can run from the queue, in which lane, and who owns it. A queued job of a kind
 * that nobody registered stays queued: a later release that registers the kind runs it.
 *
 *   load      write lane   warehouse load runs (loadRun.mts)
 *   refresh   write lane   warehouse model tables (refreshRun.mts)
 *
 * The kinds that come later register themselves here, beside their owner: quality checks and erase jobs (write lane), previews (preview lane), the calendar
 * table, period recalculation, row steps (write lane), and the go-live checks (golive lane).
 * `derive` jobs are started in process by the derive rules (appStudio/derive/deriveBackfill.mts)
 * and are not queued.
 */

import type { ClaimedJob, Lane, Outcome, RunCounts } from '../../stores/studioAppData/dataJobQueue.mts';

export type JobRunContext = {
    /** Beat the job (also its counts so far); false when the claim is lost and the run must stop. */
    beat: (counts?: Partial<RunCounts>) => Promise<boolean>;
    /** True once the server stops: finish the chunk, checkpoint, and answer `{ requeue: true }`. */
    stopping: () => boolean;
};

/** A run's answer: an outcome for the run log, or back to the queue (a stop, a retry after a wait). */
export type JobAnswer = Outcome | { requeue: true; delayMs?: number; errorCode?: string | null; error?: string | null } | { lost: true };

export type JobKind = {
    kind: string;
    lane: Lane;
    /** Who registered it, for a person reading the register. */
    owner: string;
    /** Whether the warehouse must be available to the organisation (the switch and the consent). */
    needsWarehouse: boolean;
    run: (job: ClaimedJob, ctx: JobRunContext) => Promise<JobAnswer>;
};

const kinds = new Map<string, JobKind>();

/** Register a kind; each once. */
export function registerJobKind(k: JobKind): void {
    if (kinds.has(k.kind)) throw new Error(`The data job kind "${k.kind}" is registered twice.`);
    kinds.set(k.kind, Object.freeze(k));
}

export function jobKind(kind: string): JobKind | null {
    return kinds.get(kind) || null;
}

export function registeredKinds(): JobKind[] {
    return [...kinds.values()];
}

/** For tests: forget a kind a test registered. */
export function _unregisterJobKind(kind: string): void {
    kinds.delete(kind);
}
