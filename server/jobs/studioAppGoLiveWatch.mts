/**
 * App Studio: the watch after a version of an app goes live. Each pass compares the runs of the live
 * version with those of the version it replaced and, at the first thing that got worse, sends the
 * owner one notice and one mail (appStudio/goLive/watch.mts says what counts and when a watch ends).
 *
 * Behind a Postgres advisory lock (one replica per pass) and the apps module gate. Every 5 minutes,
 * and once shortly after boot. The pass is handed in by boot (boot/startupJobs.js): jobs/ sits below
 * the App Studio feature and does not require it (server/layering.test.js). Requiring this module
 * starts nothing.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log') as { info(...a: unknown[]): void; warn(...a: unknown[]): void };

export const LOCK_KEY = 0xBEEF13A;
const INTERVAL_MS = 5 * 60 * 1000;
const BOOT_DELAY_MS = 60 * 1000;

/** One pass of the feature (watch.mts watchPass): how many watches ended which way. */
export type WatchPass = () => Promise<Record<string, number>>;

type Tick = () => Promise<unknown>;
type Gate = (module: string, tick: Tick, name: string) => Tick;

let timer: NodeJS.Timeout | null = null;

/** One pass, with a log line when a watch ended. */
export async function watchTick(pass: WatchPass): Promise<Record<string, number>> {
    const out = await pass();
    const ended = Object.entries(out).filter(([k, n]) => k !== 'watching' && n > 0);
    if (ended.length) log.info(`[StudioGoLiveWatch] ${ended.map(([k, n]) => `${n} ${k}`).join(', ')}`);
    return out;
}

/** Mounts the interval and the boot tick behind the lock and the module gate. `gate` and `pool` are test seams. */
export function start({ pass, gate, pool }: { pass: WatchPass; gate?: Gate; pool?: unknown }): void {
    if (timer) return;
    const { createLockedTick } = nodeRequire('./lib/workerPool') as { createLockedTick: (o: Record<string, unknown>) => Tick };
    const tick = createLockedTick({
        pool: pool ?? (nodeRequire('../db') as { pool: unknown }).pool,
        lockKey: LOCK_KEY,
        job: 'studio_golive_watch',
        label: 'StudioGoLiveWatch',
        run: async () => { await watchTick(pass); return true; },
    });
    const moduleGatedTick = gate ?? (nodeRequire('../modules') as { moduleGatedTick: Gate }).moduleGatedTick;
    const gated = moduleGatedTick('apps', tick, 'studioGoLiveWatch');
    const run = (what: string) => () => { gated().catch((e: unknown) => log.warn(`[StudioGoLiveWatch] ${what} error:`, (e as Error)?.message)); };
    timer = setInterval(run('tick'), INTERVAL_MS);
    timer.unref?.();
    setTimeout(run('boot tick'), BOOT_DELAY_MS).unref?.();
}

export function stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
}
