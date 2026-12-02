/**
 * The lease of a run on its row: while it holds, this process is the one that runs the item (./runHeartbeat.mts keeps it
 * and says now and then that it is alive). It ends in two ways, and the run then stops before its next outside effect:
 *
 *   - its owner stopped it (stores/coworkRunLive.mts requestStop, on whichever server that was asked);
 *   - its row was closed meanwhile, because nothing was heard of it for too long (a database that was away, a server
 *     that was suspended). Its item may be running again by then.
 *
 * A run asks `check` before every model round and every tool call; a run of fixed steps hands over its run of the
 * automation engine (`follow`), which is cancelled when the lease ends and asks by itself before every step.
 *
 * When the row cannot be read the lease still holds for LEASE_MS after the last word that was heard: before that the row
 * cannot have been closed.
 */

import { RunStoppedError, RunTakenOverError } from './runDeadline.mts';

/** Shorter than a run may be silent (stores/coworkRunLive.mts RUN_SILENT_MS). */
export const LEASE_MS = 150_000;

export interface RunLease {
    /** Aborts when the lease ends, with why (RunStoppedError, RunTakenOverError). */
    readonly signal: AbortSignal;
    /** The row it claimed (null: a store that keeps none). */
    claimed(runId: string | null): void;
    /** The run of the automation engine that does the work, and how to cancel it. */
    follow(cancel: () => unknown): void;
    /** Throws why when the lease has ended: asked before anything that reaches outside. */
    check(): Promise<void>;
    /** What an answer about its row means (linkPlanRun hears one too). Throws when the lease ended with it. */
    heard(state: { ours: boolean; stop: boolean }): void;
    /** Why the lease ended, else `err`. */
    reasonFor(err: unknown): unknown;
    /** The row it claimed (null: none), and whether that row was taken from it (RunTakenOverError). */
    held(): { runId: string | null; takenOver: boolean };
}

export interface LeaseDeps {
    beat: (runId: string) => Promise<{ ours: boolean; stop: boolean }>;
    now?: () => number;
    leaseMs?: number;
}

/** The lease, and its next word: `tick` never throws. */
export function makeRunLease(control: AbortController, deps: LeaseDeps): RunLease & { tick: () => Promise<unknown> } {
    const { signal } = control;
    const now = deps.now ?? Date.now;
    let row: string | null = null;
    let lastHeard = now();

    const end = (why: Error) => { if (!signal.aborted) control.abort(why); };
    const hear = (state: { ours: boolean; stop: boolean }) => {
        if (!state.ours) end(new RunTakenOverError());
        else if (state.stop) end(new RunStoppedError());
    };
    /** Say it is alive, and hear how the row stands; a row that cannot be read costs nothing while the lease holds. */
    const word = async (): Promise<unknown> => {
        if (!row) return null;
        const at = now();
        try {
            hear(await deps.beat(row));
            lastHeard = at;
            return null;
        } catch (e) {
            if (now() - lastHeard >= (deps.leaseMs ?? LEASE_MS)) end(new RunTakenOverError());
            return e;
        }
    };
    return {
        signal,
        claimed(runId) {
            row = runId;
            lastHeard = now();
        },
        follow(cancel) {
            if (signal.aborted) cancel();
            else signal.addEventListener('abort', () => { cancel(); }, { once: true });
        },
        async check() {
            signal.throwIfAborted();
            await word();
            signal.throwIfAborted();
        },
        heard(state) {
            hear(state);
            signal.throwIfAborted();
        },
        reasonFor: (err) => (signal.aborted ? signal.reason : err),
        held: () => ({ runId: row, takenOver: signal.aborted && signal.reason instanceof RunTakenOverError }),
        tick: word,
    };
}

/** A run that holds no lease (a store without rows, a test): nothing ends it. */
export const NO_LEASE: RunLease = Object.freeze({
    signal: new AbortController().signal, claimed() {}, follow() {}, async check() {}, heard() {}, reasonFor: (err: unknown) => err,
    held: () => ({ runId: null, takenOver: false }),
});
