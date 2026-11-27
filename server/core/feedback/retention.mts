/**
 * How long a conversation a member attached to a report or a rating is kept, and how long the Privacy Shield timing
 * rows stay. Started by boot/startupPrunes.js (`start()`); requiring this module starts nothing.
 *
 *   FEEDBACK_SNAPSHOT_RETENTION_DAYS   days an attached conversation is kept (default 30; 0 = keep). The report or the
 *                                      rating itself stays: only the copy of the conversation goes.
 *   PRIVACY_TIMING_RETENTION_DAYS      days a Privacy Shield timing row is kept (default 30, at least 7: the admin
 *                                      summary reads the last week).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type EnvInt = (name: string, fallback: number, opts?: { min?: number; max?: number }) => number;
const envInt = (nodeRequire('../../utils/envNumber.mts') as { envInt: EnvInt }).envInt;
type Log = { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };
const log = (): Log => nodeRequire('../../telemetry/log.js') as Log;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionDeps {
    dropReportSnapshotsBefore: (cutoff: Date) => Promise<number>;
    dropFeedbackSnapshotsBefore: (cutoff: Date) => Promise<number>;
    pruneTimingsBefore: (cutoff: Date) => Promise<void>;
    now?: () => number;
}

export interface RetentionPolicy {
    snapshotDays: number;
    timingDays: number;
}

export function retentionPolicy(): RetentionPolicy {
    return {
        snapshotDays: envInt('FEEDBACK_SNAPSHOT_RETENTION_DAYS', 30, { min: 0 }),
        timingDays: envInt('PRIVACY_TIMING_RETENTION_DAYS', 30, { min: 7 }),
    };
}

/** One sweep. Returns how many attached conversations were removed. */
export async function sweepOnce(deps: RetentionDeps, policy: RetentionPolicy = retentionPolicy()): Promise<number> {
    const now = (deps.now ?? Date.now)();
    let removed = 0;
    if (policy.snapshotDays > 0) {
        const cutoff = new Date(now - policy.snapshotDays * DAY_MS);
        removed += await deps.dropReportSnapshotsBefore(cutoff);
        removed += await deps.dropFeedbackSnapshotsBefore(cutoff);
    }
    await deps.pruneTimingsBefore(new Date(now - policy.timingDays * DAY_MS));
    return removed;
}

function serverDeps(): RetentionDeps {
    const reports = (nodeRequire('../../stores/problemReportStore.mts') as typeof import('../../stores/problemReportStore.mts')).problemReports();
    const timings = (nodeRequire('../../stores/privacyTimingStore.mts') as typeof import('../../stores/privacyTimingStore.mts')).privacyTimings();
    const feedback = nodeRequire('../../stores/feedbackStore.js') as { dropSnapshotsBefore: (cutoff: Date) => Promise<number> };
    return {
        dropReportSnapshotsBefore: (c) => reports.dropSnapshotsBefore(c),
        dropFeedbackSnapshotsBefore: (c) => feedback.dropSnapshotsBefore(c),
        pruneTimingsBefore: (c) => timings.pruneBefore(c),
    };
}

/** The daily sweep (idempotent statements: safe when several replicas run it). */
export function start(): void {
    const run = async () => {
        try {
            const n = await sweepOnce(serverDeps());
            if (n > 0) log().info(`[FeedbackRetention] removed ${n} attached conversation${n === 1 ? '' : 's'}`);
        } catch (err) {
            log().warn('[FeedbackRetention] sweep failed:', (err as Error).message);
        }
    };
    setTimeout(run, 150_000).unref();
    setInterval(run, DAY_MS).unref();
}
