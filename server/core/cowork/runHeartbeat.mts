/**
 * A Cowork run says now and then that it is alive (stores/coworkRunLive.mts), while `work` goes on (./coworkRunner.js
 * wraps every start in this). What it hears back is its owner's Stop, also when it was pressed on another server: the
 * run is then stopped here (./runDeadline.mts, and the engine's own cancel for a run of fixed steps). When the server
 * stops, the saying stops with it, and the reaper releases the item a few minutes later instead of at its time limit.
 */

import { createRequire } from 'node:module';
import { stopLiveRun } from './runDeadline.mts';

const nodeRequire = createRequire(import.meta.url);
const { bestEffort } = nodeRequire('../../utils/bestEffort.js') as { bestEffort: (label: string, err: unknown) => void };

export const BEAT_EVERY_MS = 15_000;
/** The first beat, once the run has its row. */
export const FIRST_BEAT_MS = 1_000;

export interface HeartbeatDeps {
    beat?: (scheduleId: string) => Promise<{ stop: boolean }>;
    everyMs?: number;
    firstMs?: number;
}

export async function withHeartbeat<T>(scheduleId: string, work: () => Promise<T>, deps: HeartbeatDeps = {}): Promise<T> {
    const beat = deps.beat ?? ((id: string) => (nodeRequire('../../stores/coworkStore.js') as { beat: NonNullable<HeartbeatDeps['beat']> }).beat(id));
    const tick = () => {
        beat(scheduleId).then(({ stop }) => { if (stop) stopLiveRun(scheduleId); }).catch((e: unknown) => bestEffort('core/cowork/runHeartbeat', e));
    };
    const first = setTimeout(tick, deps.firstMs ?? FIRST_BEAT_MS);
    const timer = setInterval(tick, deps.everyMs ?? BEAT_EVERY_MS);
    // A heartbeat never keeps the process alive on its own.
    for (const t of [first, timer]) t.unref?.();
    try {
        return await work();
    } finally {
        clearTimeout(first);
        clearInterval(timer);
    }
}
