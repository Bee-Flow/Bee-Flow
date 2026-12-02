/**
 * The runs of Cowork items that are on the go, as their rows say it (next to stores/coworkStore.js, which re-exports
 * these): a run says now and then that it is alive, hears there that its owner wants it stopped, and is closed as
 * interrupted once it stopped saying so. All of it in the database, so it holds over every server that runs Cowork.
 *
 * A run is its ROW: a row that is closed is taken from whoever runs it, who hears so on its next word and stops before
 * its next step (core/cowork/runLease.mts). So before a silent run is closed, what could still act for it is stopped
 * (its run of the automation engine), and the moment it was started for is over: what it may have done is never done a
 * second time by itself. The one exception is a run of the clock that is known to have changed and sent nothing
 * (`startsAgain`, core/cowork/runRestart.mts): its moment stands, so the next tick starts it again.
 */

import { createRequire } from 'node:module';
import type { Client, CoworkDb as Db, Row } from './lib/coworkDb.mts';

const nodeRequire = createRequire(import.meta.url);
const { bestEffort } = nodeRequire('../utils/bestEffort.js') as { bestEffort: (label: string, err: unknown) => void };

/** A run that did not say it is alive for this long is over: the server it ran on stopped. */
export const RUN_SILENT_MS = 180_000;
export const INTERRUPTED_TEXT = 'This run was interrupted — the server stopped before it finished.';

/** The open runs an item has, as Stop reads them. */
export interface OpenRun { id: string; automationRunId: string | null; silent: boolean }
/** A run that cannot be on the go any more, before it is closed. */
export interface StaleRun { id: string; scheduleId: string; automationRunId: string | null; triggerKind: string; planId: string | null }
/** Stop what could still act for a run that is about to be closed (its run of the automation engine). */
export type Fence = (run: StaleRun) => Promise<unknown>;
/** Whether a run of the clock that is about to be closed changed and sent nothing, so its moment may be run again. */
export type StartsAgain = (run: StaleRun) => Promise<boolean>;
/** What a sweep is handed: the fence, and who says that a moment may be run again (nobody: never). */
export interface CloseHow { fence?: Fence | undefined; startsAgain?: StartsAgain | undefined }

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const rowsOf = (res: unknown): Row[] => {
    const rows = res && typeof res === 'object' ? (res as { rows?: unknown }).rows : null;
    return Array.isArray(rows) ? rows as Row[] : [];
};

/** Close open runs as interrupted. */
const closeSql = (which: string) => `
    UPDATE cowork_runs
       SET status = 'error', error = $1, produced_output = FALSE, finished_at = NOW(),
           outcome_json = COALESCE(outcome_json, '{"kind":"interrupted"}'),
           duration_ms = GREATEST(0, EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000)::int
     WHERE finished_at IS NULL AND (${which})
     RETURNING id`;

/**
 * An item that says it runs while no run of it is open is free again. Read in a statement of its own once the item's
 * lock is held: a run of it that closed or opened meanwhile is then seen, where a wait for the lock inside this
 * statement would leave its read of the runs as it was before the wait. One item is locked whatever it says (a run of it
 * that is closing now holds it, and says 'running' while this run looked open); the sweep over all of them locks the
 * ones that look wedged, and what it misses now it frees on the next tick.
 */
const WEDGED = (which: string) => `last_status = 'running' AND ${which} AND NOT EXISTS (SELECT 1 FROM cowork_runs r WHERE r.schedule_id = cowork_schedules.id AND r.finished_at IS NULL)`;
const LOCK_ITEM = 'SELECT id FROM cowork_schedules WHERE id = $1 FOR UPDATE';
const LOCK_WEDGED = `SELECT id FROM cowork_schedules WHERE ${WEDGED('TRUE')} ORDER BY id FOR UPDATE`;
const FREE_SQL = (which: string) => `UPDATE cowork_schedules SET last_status = 'error', last_result = $1 WHERE ${WEDGED(which)}`;

const SILENT = `heartbeat_at IS NOT NULL AND heartbeat_at < NOW() - ($2::bigint * INTERVAL '1 millisecond')`;

interface LiveDeps {
    db?: Db;
    ready?: () => Promise<unknown>;
    /** The item's moment that passed is over (./coworkClock.mts passMoment). */
    passMoment?: (scheduleId: string) => Promise<unknown>;
}

export function makeCoworkRunLive({ db = nodeRequire('../db.js') as Db, ready = async () => {}, passMoment = async () => {} }: LiveDeps = {}) {
    /** The run is alive. `ours` is false when its row was closed, `stop` when its owner wants it stopped. */
    async function beat(runId: string): Promise<{ ours: boolean; stop: boolean }> {
        await ready();
        const row = await db.getOne('UPDATE cowork_runs SET heartbeat_at = NOW() WHERE id = $1 AND finished_at IS NULL RETURNING stop_requested', [runId]);
        return { ours: !!row, stop: row?.stop_requested === true };
    }

    /** Its owner wants the item's open runs stopped. Answers them. */
    async function requestStop(scheduleId: string): Promise<OpenRun[]> {
        await ready();
        const rows = await db.getAll(
            `UPDATE cowork_runs SET stop_requested = TRUE WHERE schedule_id = $1 AND finished_at IS NULL
             RETURNING id, automation_run_id, (heartbeat_at IS NOT NULL AND heartbeat_at < NOW() - ($2::bigint * INTERVAL '1 millisecond')) AS silent`,
            [scheduleId, RUN_SILENT_MS],
        );
        return rows.map((r) => ({ id: String(r.id), automationRunId: text(r.automation_run_id), silent: r.silent === true }));
    }

    /** Free the item when no run of it is open: its lock first, then the read of its runs. */
    async function freeItem(c: Client, scheduleId: string): Promise<void> {
        await c.query(LOCK_ITEM, [scheduleId]);
        await c.query(FREE_SQL('id = $2'), [INTERRUPTED_TEXT, scheduleId]);
    }

    /** The moment of a run of the clock is over, unless the run is known to have changed and sent nothing. */
    async function settleMoment(run: StaleRun, startsAgain: StartsAgain | undefined): Promise<void> {
        if (run.triggerKind !== 'schedule') return;
        // Asked while the run is still open and after the fence, so the answer is about a run nothing acts for any more.
        // No answer is a no: the moment is over.
        const again = startsAgain ? await startsAgain(run).catch((e: unknown) => { bestEffort('stores/coworkRunLive:startsAgain', e); return false; }) : false;
        if (!again) await passMoment(run.scheduleId);
    }

    /** Close one run that is (still) stale, and free its item when no other run of it is open. Answers whether it was. */
    async function closeStale(run: StaleRun, which: string, params: unknown[], { fence, startsAgain }: CloseHow): Promise<boolean> {
        await fence?.(run);
        await settleMoment(run, startsAgain);
        return db.withTransaction(async (c) => {
            const closed = rowsOf(await c.query(closeSql(`id = $4 AND (${which})`), [INTERRUPTED_TEXT, RUN_SILENT_MS, ...params, run.id]));
            if (closed.length === 0) return false;
            await freeItem(c, run.scheduleId);
            return true;
        });
    }

    /** Close the open runs that match. `which` reads $2 (silent after) and $3. Answers how many. */
    async function closeAll(which: string, param: unknown, how: CloseHow): Promise<number> {
        const rows = await db.getAll(
            `SELECT id, schedule_id, automation_run_id, trigger_kind, plan_id FROM cowork_runs WHERE $1::text IS NOT NULL AND finished_at IS NULL AND (${which})`,
            [INTERRUPTED_TEXT, RUN_SILENT_MS, param],
        );
        let closed = 0;
        let failed: unknown = null;
        for (const r of rows) {
            const run = { id: String(r.id), scheduleId: String(r.schedule_id), automationRunId: text(r.automation_run_id), triggerKind: String(r.trigger_kind), planId: text(r.plan_id) };
            // One that cannot be closed now stays open for the next sweep; it never keeps the others waiting.
            if (await closeStale(run, which, [param], how).catch((e: unknown) => { failed = e; return false; })) closed += 1;
        }
        if (failed) throw failed;
        return closed;
    }

    /**
     * The item's runs whose server is gone are closed now, and the item is free again. Answers how many. Its owner asked
     * for this (Stop), so the moment is over whatever the run did.
     */
    async function releaseSilent(scheduleId: string, { fence }: { fence?: Fence } = {}): Promise<number> {
        await ready();
        const closed = await closeAll(`schedule_id = $3::text AND ${SILENT}`, scheduleId, { fence });
        await db.withTransaction((c) => freeItem(c, scheduleId));
        return closed;
    }

    /**
     * Close runs that cannot be on the go any more, and release the schedule they wedged: a run that said it was alive
     * and has been silent since (a restart, an out-of-memory kill), and one that never said so and has been open
     * `olderThanMs` (a run from an older server, an early return). One that still says so is on the go, however long it
     * takes: a step that waits may take hours, and every run has its own time limit. `getDueSchedules` leaves 'running' out, so without
     * this that schedule would silently never run again. Called from the runner tick, before it asks what is due: a run
     * `startsAgain` says yes to is closed with its moment standing, so that same tick finds it due.
     */
    async function reapStaleRuns({ olderThanMs = 30 * 60 * 1000, fence, startsAgain }: { olderThanMs?: number } & CloseHow = {}): Promise<number> {
        await ready();
        const age = Math.max(60_000, Math.round(Number(olderThanMs) || 0));
        await db.withTransaction(async (c) => {
            await c.query(LOCK_WEDGED);
            await c.query(FREE_SQL('TRUE'), [INTERRUPTED_TEXT]);
        }).catch((e: unknown) => bestEffort('stores/coworkRunLive:free', e));
        return closeAll(`(${SILENT}) OR (heartbeat_at IS NULL AND started_at < NOW() - ($3::bigint * INTERVAL '1 millisecond'))`, age, { fence, startsAgain });
    }

    return { beat, requestStop, releaseSilent, reapStaleRuns };
}
