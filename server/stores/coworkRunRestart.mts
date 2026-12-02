/**
 * What is known about a run of the clock that was cut off, for the question whether its moment may be run again
 * (core/cowork/runRestart.mts decides; next to stores/coworkRunLive.mts, which closes the run).
 *
 * Read while the run is still open. Null when the question does not arise: the run followed no plan of its item, its
 * item is off, or the moment is not due any more (its owner chose a new one meanwhile).
 */

import { createRequire } from 'node:module';
import type { CoworkDb as Db } from './lib/coworkDb.mts';

const nodeRequire = createRequire(import.meta.url);

export interface RestartFacts {
    /** The plan the run followed, as it was approved. */
    definition: unknown;
    /** Runs of the clock for this same moment that were cut off before this one. */
    cutOffBefore: number;
}

function parse(text: unknown): unknown {
    if (typeof text !== 'string') return null;
    try { return JSON.parse(text); } catch { return null; }
}

export function makeCoworkRunRestart({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}) {
    /**
     * A run of the clock starts at or after its moment, and the moment only moves when a run of it ends: every earlier
     * run that started since the moment was for this same one.
     */
    async function restartFactsOf(runId: string): Promise<RestartFacts | null> {
        await ready();
        const row = await db.getOne(
            `SELECT p.definition_json,
                    (SELECT COUNT(*)::int FROM cowork_runs o
                      WHERE o.schedule_id = s.id AND o.id <> r.id AND o.trigger_kind = 'schedule' AND o.finished_at IS NOT NULL
                        AND o.started_at >= s.next_run_at AND o.outcome_json LIKE '%"kind":"interrupted"%') AS cut_off_before
               FROM cowork_runs r
               JOIN cowork_schedules s ON s.id = r.schedule_id
               JOIN cowork_plans p ON p.id = r.plan_id AND p.schedule_id = s.id
              WHERE r.id = $1 AND r.finished_at IS NULL AND r.trigger_kind = 'schedule'
                AND s.trigger_kind = 'schedule' AND s.is_active = TRUE AND s.next_run_at <= NOW()`,
            [runId],
        );
        if (!row) return null;
        return { definition: parse(row.definition_json), cutOffBefore: Number(row.cut_off_before ?? 0) };
    }

    return { restartFactsOf };
}

export type CoworkRunRestart = ReturnType<typeof makeCoworkRunRestart>;

let defaultStore: CoworkRunRestart | null = null;

/** The store on the server's pool, after the Cowork schema. */
export function coworkRunRestart(): CoworkRunRestart {
    if (!defaultStore) {
        defaultStore = makeCoworkRunRestart({ ready: () => (nodeRequire('./coworkStore.js') as { initDB: () => Promise<unknown> }).initDB() });
    }
    return defaultStore;
}
