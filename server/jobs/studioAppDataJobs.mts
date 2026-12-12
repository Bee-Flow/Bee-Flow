/**
 * App Studio: the worker of the data job queue (stores/studioAppData/dataJobQueue.mts). Load
 * runs now; the kinds that come later register in appStudio/warehouse/jobKinds.mts and run here.
 *
 * Every STUDIO_WH_TICK_MS (5 s), under a Postgres advisory lock (one replica claims per tick):
 * the pass sweeps (silent jobs back to the queue, overdue ones failed, schedules, retention) and
 * claims as many jobs as this process has free slots. The claim is short and gives its
 * connection back before any work starts: the jobs then run outside the lock, each beating its
 * row, so the next tick can claim more while they run.
 *
 *   STUDIO_WH_WORKERS          jobs of the write and preview lanes this process runs at once (2)
 *   STUDIO_APP_GOLIVE_WORKERS  go-live checks this process runs at once (1)
 * 0 is no limit for either.
 *
 * STOPPING (`stop`, from the graceful shutdown): no new claims; every running job finishes its
 * chunk, writes its checkpoint and goes back to the queue, and `stop` resolves once they did. A
 * process that is killed outright leaves its jobs running without a beat: the next sweep of any
 * replica puts them back in the queue after STALE_SECONDS, and they go on from their checkpoint.
 *
 * The pass (what to claim and how a job runs) is handed in by whoever starts the worker
 * (boot/startupJobs.js): jobs/ sits below the App Studio feature and does not require it
 * (server/layering.test.js).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const log = nodeRequire('../telemetry/log') as { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };

export const LOCK_KEY = 0xBEEF118;
const BOOT_DELAY_MS = 20_000;
const UNLIMITED = 64;

type Lane = 'write' | 'preview' | 'golive';
export type ClaimedLike = { jobId: string; lane: Lane };
export type Slots = { data: number; golive: number };
export interface DataJobsPass {
    sweep(): Promise<unknown>;
    claim(slots: Slots): Promise<ClaimedLike[]>;
    run(job: ClaimedLike, stopping: () => boolean): Promise<void>;
}

export function workerLimits() {
    return {
        tickMs: envInt('STUDIO_WH_TICK_MS', 5000, { min: 250 }),
        workers: envInt('STUDIO_WH_WORKERS', 2, { min: 0 }),
        goliveWorkers: envInt('STUDIO_APP_GOLIVE_WORKERS', 1, { min: 0 }),
    };
}

const running = new Map<string, { lane: Lane; done: Promise<void> }>();
let stopping = false;
let timer: NodeJS.Timeout | null = null;

/** The free slots of this process. */
export function freeSlots(): Slots {
    const limits = workerLimits();
    const busy = (golive: boolean) => [...running.values()].filter((r) => (r.lane === 'golive') === golive).length;
    const cap = (n: number) => (n === 0 ? UNLIMITED : n);
    return { data: Math.max(0, cap(limits.workers) - busy(false)), golive: Math.max(0, cap(limits.goliveWorkers) - busy(true)) };
}

function launch(pass: DataJobsPass, job: ClaimedLike): void {
    const done = pass.run(job, () => stopping)
        .catch((e: unknown) => log.warn(`[StudioAppDataJobs] job ${job.jobId} ended with an error:`, (e as Error)?.message))
        .finally(() => { running.delete(job.jobId); });
    running.set(job.jobId, { lane: job.lane, done });
}

/** One tick: sweep and claim under the lock, start the claimed jobs after it. */
export async function claimAndLaunch(pass: DataJobsPass): Promise<ClaimedLike[]> {
    if (stopping) return [];
    await pass.sweep();
    const slots = freeSlots();
    if (slots.data <= 0 && slots.golive <= 0) return [];
    return pass.claim(slots);
}

export function launchAll(pass: DataJobsPass, claimed: ClaimedLike[]): boolean {
    for (const job of claimed) launch(pass, job);
    return true;
}

/** Mount the tick behind the apps module gate. `gate` and `pool` are test seams. */
export function start({ pass, gate, pool }: { pass: () => DataJobsPass; gate?: (name: string, tick: () => Promise<void>, label: string) => () => Promise<void>; pool?: unknown }): void {
    if (timer) return;
    stopping = false;
    const { createLockedTick } = nodeRequire('./lib/workerPool') as { createLockedTick: (o: Record<string, unknown>) => () => Promise<void> };
    let resolved: DataJobsPass | null = null;
    const passOf = () => (resolved ||= pass());
    const tick = createLockedTick({
        pool: pool || (nodeRequire('../db') as { pool: unknown }).pool,
        lockKey: LOCK_KEY,
        job: 'studio_app_data_jobs',
        label: 'StudioAppDataJobs',
        run: () => claimAndLaunch(passOf()),
        work: async (claimed: ClaimedLike[]) => launchAll(passOf(), Array.isArray(claimed) ? claimed : []),
    });
    const moduleGatedTick = gate || (nodeRequire('../modules') as { moduleGatedTick: NonNullable<typeof gate> }).moduleGatedTick;
    const gatedTick = moduleGatedTick('apps', tick, 'studioAppDataJobs');
    timer = setInterval(() => { gatedTick().catch((e: unknown) => log.warn('[StudioAppDataJobs] tick error:', (e as Error)?.message)); }, workerLimits().tickMs);
    timer.unref?.();
    setTimeout(() => { gatedTick().catch((e: unknown) => log.warn('[StudioAppDataJobs] boot tick error:', (e as Error)?.message)); }, BOOT_DELAY_MS).unref?.();
}

/** Stop claiming and wait for the running jobs to put themselves back in the queue (see STOPPING). */
export async function stop(): Promise<void> {
    stopping = true;
    if (timer) clearInterval(timer);
    timer = null;
    await Promise.allSettled([...running.values()].map((r) => r.done));
}

/** For tests: what runs, and a fresh start. */
export function _running(): string[] {
    return [...running.keys()];
}
export function _reset(): void {
    stopping = false;
    running.clear();
    if (timer) clearInterval(timer);
    timer = null;
}
