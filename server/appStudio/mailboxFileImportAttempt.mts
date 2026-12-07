/**
 * One attempt at a file of a mailbox import: the bookkeeping that keeps a file the server stopped
 * in the middle of from leaving its rows twice (mailboxFileImportWrite.mts writes the rows).
 *
 * NO ROW TWICE AFTER AN INTERRUPTION. Every file gets a log entry before its first row is written
 * (its "attempt"), and every row it adds goes into the row ledger tagged with that attempt and the
 * file. A server that stops in the middle (or a take-back that fails) leaves those rows tagged;
 * the log shows the entry as stopped part-way, with how far it got. The next attempt at the SAME
 * file (Import again, or the next sync finding the mail again) first deletes the rows earlier
 * unfinished attempts of that file added, then imports it whole. A keyed import needs no such
 * clean-up: its rows are matched by key, so a second attempt updates them instead of adding them.
 * A finished file settles its attempts: the rows stay in the ledger untagged when the import
 * removes rows missing from later files, and leave it otherwise.
 *
 * A RUNNING ATTEMPT IS NEVER CLEARED. It writes its entry at least every HEARTBEAT_MS, however slow
 * its batches, and only an entry silent for LIVE_ATTEMPT_SECONDS counts as cut off (the ledger in
 * stores/studioAppData/mailFileImports.mts). That window sits well below the 15-minute claim on a
 * connector's sync, so the attempt a crash cut off is dead by the time the next sync can bring the
 * same file in again.
 */

import type { FileTarget, ImportLogStore, WriteDeps } from './mailboxFileImportWrite.mts';

/** Batches between two progress writes. */
const PROGRESS_EVERY = 10;
/**
 * The longest a running attempt goes without writing its entry, however slow its batches
 * (LIVE_ATTEMPT_SECONDS in stores/studioAppData/mailFileImports.mts sits well above it).
 */
export const HEARTBEAT_MS = 30_000;

/** What an attempt needs of the write's seams. */
export type AttemptSeams = {
    importLog: ImportLogStore | null;
    deleteRows: NonNullable<WriteDeps['deleteRows']>;
    now: () => number;
};

/** One attempt at a file: its log entry, the file it is of, and when its entry was written (the heartbeat's clock). */
export type Attempt = { entryId: string | null; fileRef: string | null; startedAt: number };

/** Where the file came from, the same on every attempt: the message, the name and the size. */
const fileRefOf = (target: FileTarget): string | null => (target.ref ? `${target.ref.messageId}\u0000${target.file}\u0000${target.ref.size}` : null);

/** The log entry of this attempt, written before the first row is. */
export async function startAttempt(target: FileTarget, total: number, seams: AttemptSeams): Promise<Attempt> {
    const log = seams.importLog;
    const entryId = log ? await log.start(target.app.id, target.connectorId, target.app.userId, { file: target.file, ref: target.ref, total }) : null;
    return { entryId, fileRef: fileRefOf(target), startedAt: seams.now() };
}

/** A keyless file imported again: the rows earlier unfinished attempts of it added go first. */
export async function clearEarlierAttempts(target: FileTarget, attempt: Attempt, keyed: boolean, seams: AttemptSeams): Promise<void> {
    const log = seams.importLog;
    if (keyed || !log || !attempt.entryId || !attempt.fileRef) return;
    const left = await log.earlierAttemptRows(target.app.id, target.connectorId, attempt.fileRef, attempt.entryId);
    if (!left.length) return;
    await seams.deleteRows(target.app, target.table, left);
    await log.dropRows(target.app.id, target.connectorId, left);
}

/**
 * The attempt's heartbeat, after every batch: the entry's progress, written every PROGRESS_EVERY
 * batches and whenever HEARTBEAT_MS has passed since the entry was last written.
 */
export function heartbeat(attempt: Attempt, seams: AttemptSeams): (done: number) => Promise<void> {
    let batches = 0;
    let last = attempt.startedAt;
    return async (done) => {
        batches += 1;
        const log = seams.importLog;
        if (!attempt.entryId || !log) return;
        const now = seams.now();
        if (batches % PROGRESS_EVERY !== 0 && now - last < HEARTBEAT_MS) return;
        last = now;
        await log.progress(attempt.entryId, done);
    };
}

/** A finished file: its attempts are settled in the ledger, or (without an attempt) a removing import notes its rows. */
export async function settle(target: FileTarget, attempt: Attempt, inserted: string[], seams: AttemptSeams): Promise<void> {
    const log = seams.importLog;
    if (!log) return;
    if (attempt.fileRef) { await log.settleAttempts(target.app.id, target.connectorId, attempt.fileRef, Boolean(target.fi.removeMissing)); return; }
    if (target.fi.removeMissing && inserted.length) await log.addRows(target.app.id, target.connectorId, target.table.id, inserted);
}
