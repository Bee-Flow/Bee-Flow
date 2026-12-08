/**
 * One pass over the App Studio apps that are not on Postgres yet: each app moved by
 * studioPgMigration.mts in its own transaction, one after the other. The server runs a pass at
 * start (boot/startupStudioEngine.mts).
 */

import type { AppRow, MigrationResult } from './studioPgMigration.mts';
import { problemLine, problemsOf } from './studioPgMoveProblems.mts';
import type { MoveProblem } from './studioPgMoveProblems.mts';

export type PassIo = {
    /** The apps that are not on Postgres yet; `onlyNew` leaves out the ones an earlier try failed on (unless their model changed since). */
    listApps(opts: { onlyNew: boolean }): Promise<AppRow[]>;
    migrateApp(app: AppRow): Promise<MigrationResult>;
    /** Keep why the app could not be moved: the message and, per field, the problems. */
    recordFailure(app: AppRow, message: string, problems: MoveProblem[]): Promise<void>;
    /** After each app's commit (the engine drops what it cached about the app). */
    afterCommit?(appId: string): Promise<void> | void;
    warn(line: string): void;
};

export type PassSummary = {
    total: number;
    migrated: number;
    skipped: number;
    failed: Array<{ id: string; error: string }>;
    /** Values stored as empty or repaired, over all apps. */
    valueProblems: number;
    ms: number;
};

function noteOutcome(io: PassIo, summary: PassSummary, res: MigrationResult): void {
    if (res.status === 'skipped') summary.skipped += 1;
    else summary.migrated += 1;
    summary.valueProblems += res.coercionCount;
    const dangling = res.danglingRelations.reduce((n, d) => n + d.rows, 0);
    if (res.coercionCount || dangling) {
        io.warn(`[StudioEngine] app ${res.id}: ${res.coercionCount} values did not fit their field type and ${dangling} relation values pointed at a missing row; they were stored as empty`);
    }
}

/** The failure of one app: a line for the app, a line per field Postgres refused, and the record on the app. */
async function noteFailure(io: PassIo, summary: PassSummary, app: AppRow, e: unknown): Promise<void> {
    const message = e instanceof Error ? e.message : String(e);
    const problems = problemsOf(e);
    summary.failed.push({ id: app.id, error: message });
    io.warn(`[StudioEngine] app ${app.id} could not be moved to Postgres and stays on SQLite: ${message}`);
    for (const p of problems) io.warn(`[StudioEngine] app ${app.id}: ${problemLine(p)}`);
    await io.recordFailure(app, message, problems).catch((err) => io.warn(`[StudioEngine] app ${app.id}: the failure could not be recorded: ${err instanceof Error ? err.message : String(err)}`));
}

/**
 * Move every app that is not on Postgres yet, one after the other, each in its own transaction.
 * An app that fails does not stop the ones after it: its reason is recorded on the app and it is
 * tried again at the next pass that lists it.
 */
export async function runMigrationPass(io: PassIo, opts: { onlyNew?: boolean } = {}): Promise<PassSummary> {
    const started = Date.now();
    const apps = await io.listApps({ onlyNew: opts.onlyNew === true });
    const summary: PassSummary = { total: apps.length, migrated: 0, skipped: 0, failed: [], valueProblems: 0, ms: 0 };
    for (const app of apps) {
        try {
            const res = await io.migrateApp(app);
            // The app has moved whatever this answers: a failure here is a line in the log, not a failed app.
            if (io.afterCommit) await Promise.resolve(io.afterCommit(app.id)).catch((err) => io.warn(`[StudioEngine] app ${app.id}: moved, but its cached state could not be dropped: ${err instanceof Error ? err.message : String(err)}`));
            noteOutcome(io, summary, res);
        } catch (e) {
            await noteFailure(io, summary, app, e);
        }
    }
    summary.ms = Date.now() - started;
    return summary;
}
