// @typecheck strict
/**
 * runReaper.js — the stuck-run reaper of the automationStore aggregate
 * (re-exported by ./automations.js).
 */

'use strict';

const { initDB, pool } = require('./core');
const { MAX_ATTEMPTS } = require('./queueRecovery');

/**
 * §WS3.3 — Reap orphaned run rows. A run whose worker pod crashed stays in
 * status='running' forever (the stuck-automations reaper only touches the
 * automations row, not automation_runs), leaking into the active-runs UI /
 * concurrency guard. This finally READS last_heartbeat_at (previously a dead
 * column): a healthy long run heartbeats every 15s so it's never stale; a dead
 * run stops heartbeating and is flipped to error after the window. Falls back to
 * started_at for runs that died before their first heartbeat. Returns reaped runs
 * so the caller can emit run.failed lifecycle events.
 * @param {{ staleAfterMs?: number, queuedStaleAfterMs?: number | null }} [opts]
 */
async function reapStuckRuns({ staleAfterMs = 6 * 60_000, queuedStaleAfterMs = null } = {}) {
    await initDB();
    const queuedWindowMs = queuedStaleAfterMs ?? staleAfterMs + 5 * 60_000;
    // A row that never left 'queued' is orphaned the same way: it is created
    // queued and only becomes running once the run holds the automation's
    // marker, which a webhook or event run may wait minutes for. A worker
    // that dies in that stretch left it queued for good — listed as active,
    // skipped by retention, and blocking reapStuckAutomations' repair clause.
    // A capped queue refreshes its heartbeat at every admission attempt.
    // Other marker waiters need the full configured wait plus the stale window.
    const queuedCancellation = "status = 'queued' AND cancel_requested IS TRUE";
    const { rows } = await pool.query(
        `UPDATE automation_runs
            SET queue_input = NULL, queue_marker = NULL, status = CASE WHEN ${queuedCancellation} THEN 'cancelled' ELSE 'error' END,
                error_class = CASE WHEN ${queuedCancellation} THEN NULL ELSE COALESCE(error_class, 'RunnerDied') END,
                error = CASE WHEN ${queuedCancellation} THEN NULL ELSE COALESCE(error, 'Run stopped heartbeating — the worker crashed or was killed.') END,
                summary = CASE WHEN ${queuedCancellation} THEN 'Cancelled before execution.'
                               ELSE COALESCE(summary, 'Run interrupted — the worker stopped responding.') END,
                finished_at = NOW(),
                duration_ms = CASE WHEN ${queuedCancellation} THEN 0
                                   ELSE COALESCE(duration_ms, GREATEST(0, EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000)::int) END
          WHERE (status = 'running'
                 AND COALESCE(last_heartbeat_at, started_at) IS NOT NULL
                 AND COALESCE(last_heartbeat_at, started_at) < NOW() - ($1::int * INTERVAL '1 millisecond'))
             OR (${queuedCancellation})
             OR (status = 'queued' AND (queue_input IS NULL OR queue_attempt >= ${MAX_ATTEMPTS})
                 AND started_at IS NOT NULL
                 AND COALESCE(last_heartbeat_at, started_at) < NOW() - ($2::int * INTERVAL '1 millisecond'))
          RETURNING id, automation_id, user_id, started_by_user_id, root_run_id, mode, connections_mode, status`,
        [staleAfterMs, queuedWindowMs],
    );
    return rows.map((row) => ({ ...reapedRun(row), status: row.status }));
}

/** The addressing and privacy fields used when closing the event stream.
 * @param {{id:string, automation_id:string, user_id:string, started_by_user_id?:string|null,
 *   root_run_id?:string|null, mode?:string|null, connections_mode?:string|null}} row */
function reapedRun(row) {
    return {
        id: row.id, automationId: row.automation_id, userId: row.user_id,
        startedByUserId: row.started_by_user_id ?? null, rootRunId: row.root_run_id || row.id,
        mode: row.mode ?? null, connectionsMode: row.connections_mode ?? null,
    };
}

module.exports = { reapStuckRuns, reapedRun };
