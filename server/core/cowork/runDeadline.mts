/**
 * The time limit of one Cowork run.
 *
 * A run had none. The reaper (stores/coworkStore.js reapStaleRuns) closes a history row that has been open for thirty
 * minutes, but it only writes the row: the model loop behind it keeps going, keeps calling tools and keeps spending,
 * while the schedule is already free to start the next run on top of it.
 *
 * So every run carries a deadline. When it passes, the signal aborts: the model call in flight is cancelled (the
 * provider adapters and the agent runtime both take the signal), no further round or tool call starts, and the run
 * closes as failed with a sentence the owner can read. The limit is COWORK_RUN_MAX_MINUTES (default 20), below the
 * reaper's window so the reaper stays what it was meant to be: the backstop for a server that stopped.
 */

import { envInt } from '../../utils/envNumber.mts';
import type { RunCode } from './runCodes.mts';

/** Minutes one run may take: 1 minute to 4 hours. */
export const RUN_MAX_MINUTES_ENV = 'COWORK_RUN_MAX_MINUTES';
const DEFAULT_MAX_MINUTES = 20;

export function runMaxMs(): number {
    return envInt(RUN_MAX_MINUTES_ENV, DEFAULT_MAX_MINUTES, { min: 1, max: 240 }) * 60_000;
}

/** The error a run fails with once its deadline passed. */
export class RunDeadlineError extends Error {
    readonly minutes: number;
    readonly runCode: RunCode = 'deadline';

    constructor(maxMs: number) {
        const minutes = Math.max(1, Math.round(maxMs / 60_000));
        super(`This run was stopped after ${minutes} minute${minutes === 1 ? '' : 's'}: it took longer than a run may take.`);
        this.name = 'RunDeadlineError';
        this.minutes = minutes;
    }
}

/** The error a run fails with when its owner stopped it (POST /api/cowork/:id/stop). */
export class RunStoppedError extends Error {
    readonly runCode: RunCode = 'stopped';

    constructor() {
        super('You stopped this run.');
        this.name = 'RunStoppedError';
    }
}

/**
 * The error a run ends with when it is no longer its item's run: its row was closed meanwhile (it was silent too long,
 * stores/coworkRunLive.mts). It stops before its next step and says nothing about the item any more.
 */
export class RunTakenOverError extends Error {
    constructor() {
        super('This run was closed meanwhile: it went on without being heard of.');
        this.name = 'RunTakenOverError';
    }
}

/**
 * The runs on the go in this process, by the item they belong to: what "Stop" reaches. An item can have more than one
 * (two events, a follow-up beside an event).
 */
const live = new Map<string, Set<AbortController>>();

/** A run of this item can be stopped through `controller` from now on. Answers how to take that back. */
export function registerLive(itemId: string, controller: AbortController): () => void {
    const runs = live.get(itemId) ?? new Set<AbortController>();
    live.set(itemId, runs.add(controller));
    return () => {
        runs.delete(controller);
        if (runs.size === 0 && live.get(itemId) === runs) live.delete(itemId);
    };
}

/** Stop the runs of this item that run in this process. Answers whether there was one to stop. */
export function stopLiveRun(itemId: string): boolean {
    const runs = [...live.get(itemId) ?? []].filter((run) => !run.signal.aborted);
    for (const run of runs) run.abort(new RunStoppedError());
    return runs.length > 0;
}

export interface RunDeadline {
    /** Aborts when the deadline passes. Hand it to the model call and the agent runtime. */
    readonly signal: AbortSignal;
    /** Has the deadline passed? */
    expired(): boolean;
    /** Throw the deadline error when it passed: called before each model round and each tool call. */
    check(): void;
    /** What a run that failed after the deadline failed with: the deadline error, else the error itself. */
    reasonFor(err: unknown): unknown;
    /** Call the timer off (every exit of a run). */
    clear(): void;
}

/**
 * Start the deadline of one run. `maxMs` is for tests; a run takes the configured limit. With `itemId` the run can also
 * be stopped by its owner (`stopLiveRun`), and with `lease` by whatever ends its lease (./runLease.mts): the same signal
 * aborts, with that reason.
 */
export function startRunDeadline(maxMs: number = runMaxMs(), { itemId, lease }: { itemId?: string | null; lease?: { signal: AbortSignal } | null } = {}): RunDeadline {
    const controller = new AbortController();
    const error = new RunDeadlineError(maxMs);
    const timer = setTimeout(() => controller.abort(error), maxMs);
    // A deadline never keeps the process alive on its own.
    timer.unref?.();
    const unregister = itemId ? registerLive(itemId, controller) : () => undefined;
    const ended = () => controller.abort(lease?.signal.reason);
    if (lease?.signal.aborted) ended();
    else lease?.signal.addEventListener('abort', ended, { once: true });
    const reason = (): Error => {
        const why: unknown = controller.signal.reason;
        return why instanceof RunStoppedError || why instanceof RunTakenOverError ? why : error;
    };
    return {
        signal: controller.signal,
        expired: () => controller.signal.aborted,
        check() {
            if (controller.signal.aborted) throw reason();
        },
        // An aborted model call surfaces as the SDK's own abort error ("Request was aborted",
        // "Client disconnected..."): the owner should read why it stopped, not how.
        reasonFor: (err) => (controller.signal.aborted ? reason() : err),
        clear: () => {
            clearTimeout(timer);
            unregister();
            lease?.signal.removeEventListener('abort', ended);
        },
    };
}
