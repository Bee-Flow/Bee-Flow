/**
 * A Cowork run says now and then that it is alive (stores/coworkRunLive.mts), while `work` goes on (./coworkRunner.js
 * wraps every start in this), and hears there whether it still is its item's run and whether its owner wants it stopped:
 * what it holds is a lease (./runLease.mts). When the server stops, the saying stops with it, and the reaper releases the
 * item a few minutes later instead of at its time limit.
 */

import { createRequire } from 'node:module';
import { registerLive } from './runDeadline.mts';
import { makeRunLease, type LeaseDeps, type RunLease } from './runLease.mts';

const nodeRequire = createRequire(import.meta.url);
const { bestEffort } = nodeRequire('../../utils/bestEffort.js') as { bestEffort: (label: string, err: unknown) => void };

export const BEAT_EVERY_MS = 15_000;
/** The first beat, once the run has its row. */
export const FIRST_BEAT_MS = 1_000;

export interface HeartbeatDeps extends Partial<LeaseDeps> {
    everyMs?: number;
    firstMs?: number;
}

export async function withHeartbeat<T>(scheduleId: string, work: (lease: RunLease) => Promise<T>, deps: HeartbeatDeps = {}): Promise<T> {
    const beat = deps.beat ?? ((id: string) => (nodeRequire('../../stores/coworkStore.js') as Pick<LeaseDeps, 'beat'>).beat(id));
    const control = new AbortController();
    const lease = makeRunLease(control, { ...deps, beat });
    const unregister = registerLive(scheduleId, control);
    const tick = () => { void lease.tick().then((e) => { if (e) bestEffort('core/cowork/runHeartbeat', e); }); };
    const first = setTimeout(tick, deps.firstMs ?? FIRST_BEAT_MS);
    const timer = setInterval(tick, deps.everyMs ?? BEAT_EVERY_MS);
    // A heartbeat never keeps the process alive on its own.
    for (const t of [first, timer]) t.unref?.();
    try {
        return await work(lease);
    } finally {
        unregister();
        clearTimeout(first);
        clearInterval(timer);
    }
}
