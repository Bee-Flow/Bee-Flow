/**
 * Record triggers in a test: the write side of a test run in the app's test twin
 * (goLive/twin.mts). A write in the twin asks recordOutbox.mts for the armed triggers of its
 * table like any write; while a twin run is current, the answer is the record triggers of the
 * app's DRAFT (the version under test, armed or not), and a change they would fire on is kept in
 * the run as `wouldFire`. It never reaches the outbox (studio_app_record_events): nothing is
 * delivered, nothing starts, and a trigger counts as `fired` in the test's expectations.
 *
 * One store per process (a global symbol, like utils/testWorld.mts). Imports nothing.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export type Hook = { triggerId: string; on: string[]; allowPublicWrites: boolean };
export type WouldFire = { triggerId: string; tableId: string; event: string; rowId: string };
export type TwinRun = {
    /** The twin's app id: only its writes are caught. */
    twinId: string;
    /** The draft's record triggers by table id. */
    hooks: Map<string, Hook[]>;
    fired: { count: number; items: WouldFire[] };
};

/** Items kept; the count goes on. */
export const MAX_WOULD_FIRE = 200;

const KEY = Symbol.for('beeflow.twinRun');
type Shared = { store: AsyncLocalStorage<TwinRun> };

function shared(): Shared {
    const g = globalThis as unknown as Record<symbol, Shared | undefined>;
    let s = g[KEY];
    if (!s) {
        s = { store: new AsyncLocalStorage<TwinRun>() };
        Object.defineProperty(globalThis, KEY, { value: s, configurable: true, writable: false, enumerable: false });
    }
    return s;
}

/** Run `fn` as a test run in the twin `twinId`, with the draft's record triggers. */
export function runInTwin<T>(twinId: string, hooks: Map<string, Hook[]>, fn: (run: TwinRun) => Promise<T>): { run: TwinRun; done: Promise<T> } {
    const run: TwinRun = { twinId, hooks, fired: { count: 0, items: [] } };
    return { run, done: shared().store.run(run, () => fn(run)) };
}

/** The current twin run, or null (outside a test, every write goes its usual way). */
export function currentTwinRun(): TwinRun | null {
    return shared().store.getStore() ?? null;
}

/** The current twin run when `appId` is its twin: a write of that app is caught. */
export function twinRunOf(appId: string): TwinRun | null {
    const run = currentTwinRun();
    return run && run.twinId === appId ? run : null;
}

/** Keep one change a trigger would fire on. */
export function noteWouldFire(run: TwinRun, item: WouldFire): void {
    run.fired.count += 1;
    if (run.fired.items.length < MAX_WOULD_FIRE) run.fired.items.push(item);
}
