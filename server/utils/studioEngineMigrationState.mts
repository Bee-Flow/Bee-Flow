/**
 * Where this process is with moving App Studio apps from the SQLite engine to Postgres at start
 * (boot/startupStudioEngine.mts runs the move, core/dataEngine/studioPgMigration.mts does it).
 *
 * Two readers, which is why it sits down here and requires nothing:
 *   - the Postgres app engine (stores/lib/pgAppEnginePartsTx.js) answers a request for an app that
 *     has not moved yet with "being moved, try again" while the move runs, and with the plain
 *     engine mismatch once it has ended (the app could not be moved);
 *   - boot/startupJobs.js starts the App Studio background jobs only after the move has ended, so
 *     a sync or a trigger never meets an app that is still on its way;
 *     (the due list of the connector sync, stores/studioAppData/connectorSync.js, leaves out an app
 *     that is not on this server's engine by itself: that covers an app that could not be moved).
 *
 * Nothing begun means nothing pending: a server on the SQLite engine, a test, a CLI.
 */

let pending = 0;
let settled: Promise<void> = Promise.resolve();

/**
 * The move starts now. Answers the function that ends it (calling it twice counts once). Call it
 * in the same tick as the boot phase starts, before the first request can arrive.
 */
export function beginStudioEngineMigration(): () => void {
    pending += 1;
    let release: () => void = () => {};
    const previous = settled;
    const mine = new Promise<void>((resolve) => { release = resolve; });
    settled = Promise.all([previous, mine]).then(() => undefined);
    let ended = false;
    return () => {
        if (ended) return;
        ended = true;
        pending -= 1;
        release();
    };
}

/** Is the move at start still running in this process? */
export function isStudioEngineMigrating(): boolean {
    return pending > 0;
}

/** Resolves when no move is running (at once when none was begun). Never rejects. */
export function whenStudioEngineSettled(): Promise<void> {
    return settled;
}

/** Test-only: back to a process that never began a move. */
export function _resetForTests(): void {
    pending = 0;
    settled = Promise.resolve();
}
