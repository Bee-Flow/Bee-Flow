/**
 * The runs of Cowork items that are on the go, as their rows say it (next to stores/coworkStore.js, which re-exports
 * these): a run says now and then that it is alive, hears there that its owner wants it stopped, and is closed as
 * interrupted once it stopped saying so. All of it in the database, so it holds over every server that runs Cowork.
 */

import { createRequire } from 'node:module';
import type { CoworkDb as Db, Row } from './lib/coworkDb.mts';

const nodeRequire = createRequire(import.meta.url);
const { bestEffort } = nodeRequire('../utils/bestEffort.js') as { bestEffort: (label: string, err: unknown) => void };

/** A run that did not say it is alive for this long is over: the server it ran on stopped. */
export const RUN_SILENT_MS = 180_000;
export const INTERRUPTED_TEXT = 'This run was interrupted — the server stopped before it finished.';

/** The open runs an item has, as Stop reads them. */
export interface OpenRun { id: string; automationRunId: string | null; silent: boolean }

const rowsOf = (res: unknown): Row[] => {
    const rows = res && typeof res === 'object' ? (res as { rows?: unknown }).rows : null;
    return Array.isArray(rows) ? rows as Row[] : [];
};

/** Close open runs as interrupted, and release the items they kept running. One statement: a closed run never leaves its item claiming to run. */
const closeSql = (which: string) => `
    WITH r AS (
        UPDATE cowork_runs
           SET status = 'error', error = $1, produced_output = FALSE, finished_at = NOW(),
               outcome_json = COALESCE(outcome_json, '{"kind":"interrupted"}'),
               duration_ms = GREATEST(0, EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000)::int
         WHERE finished_at IS NULL AND (${which})
         RETURNING schedule_id
    ), s AS (
        UPDATE cowork_schedules SET last_status = 'error', last_result = $1
         WHERE id IN (SELECT schedule_id FROM r) AND last_status = 'running'
    )
    SELECT schedule_id FROM r`;

/** An item that says it runs while no run of it is open (its server stopped between the two writes) is free again. */
const FREE_SQL = (which: string) => `UPDATE cowork_schedules SET last_status = 'error', last_result = $1
    WHERE last_status = 'running' AND ${which} AND NOT EXISTS (SELECT 1 FROM cowork_runs r WHERE r.schedule_id = cowork_schedules.id AND r.finished_at IS NULL)`;

const SILENT = `heartbeat_at IS NOT NULL AND heartbeat_at < NOW() - ($2::bigint * INTERVAL '1 millisecond')`;

export function makeCoworkRunLive({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}) {
    /** The item's run is alive. Answers whether its owner wants it stopped. */
    async function beat(scheduleId: string): Promise<{ stop: boolean }> {
        await ready();
        const rows = await db.getAll('UPDATE cowork_runs SET heartbeat_at = NOW() WHERE schedule_id = $1 AND finished_at IS NULL RETURNING stop_requested', [scheduleId]);
        return { stop: rows.some((r) => r.stop_requested === true) };
    }

    /** Its owner wants the item's open runs stopped. Answers them. */
    async function requestStop(scheduleId: string): Promise<OpenRun[]> {
        await ready();
        const rows = await db.getAll(
            `UPDATE cowork_runs SET stop_requested = TRUE WHERE schedule_id = $1 AND finished_at IS NULL
             RETURNING id, automation_run_id, (heartbeat_at IS NOT NULL AND heartbeat_at < NOW() - ($2::bigint * INTERVAL '1 millisecond')) AS silent`,
            [scheduleId, RUN_SILENT_MS],
        );
        return rows.map((r) => ({ id: String(r.id), automationRunId: r.automation_run_id ? String(r.automation_run_id) : null, silent: r.silent === true }));
    }

    /** The item's runs whose server is gone are closed now, and the item is free again. Answers how many. */
    async function releaseSilent(scheduleId: string): Promise<number> {
        await ready();
        const closed = rowsOf(await db.run(closeSql(`schedule_id = $3 AND ${SILENT}`), [INTERRUPTED_TEXT, RUN_SILENT_MS, scheduleId])).length;
        await db.run(FREE_SQL('id = $2'), [INTERRUPTED_TEXT, scheduleId]);
        return closed;
    }

    /**
     * Close runs that cannot be on the go any more, and release the schedule they wedged: a run that said it was alive
     * and has been silent since (a restart, an out-of-memory kill), and one that never said so and has been open
     * `olderThanMs` (a run from an older server, an early return). `getDueSchedules` leaves 'running' out, so without
     * this that schedule would silently never run again. Called from the runner tick, before it asks what is due.
     */
    async function reapStaleRuns({ olderThanMs = 30 * 60 * 1000 }: { olderThanMs?: number } = {}): Promise<number> {
        await ready();
        const age = Math.max(60_000, Math.round(Number(olderThanMs) || 0));
        const which = `(${SILENT}) OR started_at < NOW() - ($3::bigint * INTERVAL '1 millisecond')`;
        const closed = rowsOf(await db.run(closeSql(which), [INTERRUPTED_TEXT, RUN_SILENT_MS, age])).length;
        await db.run(FREE_SQL('TRUE'), [INTERRUPTED_TEXT]).catch((e: unknown) => bestEffort('stores/coworkRunLive:free', e));
        return closed;
    }

    return { beat, requestStop, releaseSilent, reapStaleRuns };
}
