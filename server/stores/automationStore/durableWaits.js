// @typecheck strict
'use strict';

const { initDB, pool, withTransaction } = require('./core');
const { rowToRun } = require('./rowMappers');
const { makePauseRowStore } = require('./pauseRowStore.mts');

/** @typedef {import('../../core/automationModel/durableWait.mts').WaitStatus} WaitStatus */

/** @param {string} id @param {string} stepId @param {string} tokenHash */
async function replaceCallbackToken(id, stepId, tokenHash) {
    await initDB();
    const { rows } = await pool.query(
        `UPDATE automation_runs SET callback_token_hash = $3
          WHERE id = $1 AND awaiting_step_id = $2 AND status = 'awaiting_callback'
            AND cancel_requested IS NOT TRUE AND awaiting_step_expires_at > clock_timestamp()
          RETURNING id`, [id, stepId, tokenHash]);
    return rows.length > 0;
}

/** Never expose the hash to a run view, list, analytics or export.
 * @param {string} id
 * @returns {Promise<{ stepId: string, tokenHash: string } | null>}
 */
async function liveCallback(id) {
    await initDB();
    const { rows } = await pool.query(
        `SELECT awaiting_step_id, callback_token_hash FROM automation_runs
          WHERE id = $1 AND status = 'awaiting_callback' AND callback_token_hash IS NOT NULL
            AND cancel_requested IS NOT TRUE AND awaiting_step_expires_at > clock_timestamp()`, [id]);
    const row = rows[0];
    return row ? { stepId: row.awaiting_step_id, tokenHash: row.callback_token_hash } : null;
}

/** The retry date is a short lease for the timer sweep only. A crashed
 * worker leaves a due wait available to another worker after one minute.
 * @returns {Promise<Array<{ id: string, stepId: string, status: WaitStatus }>>}
 */
async function claimDueWaits() {
    await initDB();
    const { rows } = await pool.query(
        `WITH due AS (
            SELECT id FROM automation_runs
            WHERE status IN ('awaiting_time', 'awaiting_callback')
              AND awaiting_step_expires_at <= NOW()
              AND (wait_retry_at IS NULL OR wait_retry_at <= NOW())
            ORDER BY awaiting_step_expires_at, id LIMIT 25 FOR UPDATE SKIP LOCKED
        ) UPDATE automation_runs r SET wait_retry_at = NOW() + INTERVAL '1 minute'
            FROM due WHERE r.id = due.id RETURNING r.id, r.awaiting_step_id, r.status`);
    return rows.map(r => ({ id: r.id, stepId: r.awaiting_step_id, status: r.status }));
}

/**
 * @param {string} id
 * @param {string} stepId
 * @param {WaitStatus} status
 * @param {boolean} [expired]
 */
async function closeDurableWait(id, stepId, status, expired = false) {
    if (!stepId || (status !== 'awaiting_callback' && status !== 'awaiting_time')) return null;
    await initDB();
    return withTransaction(async client => {
        const terminal = expired ? 'error' : 'cancelled';
        const summary = expired ? 'The external callback did not arrive in time.' : 'Wait cancelled.';
        const { rows } = await client.query(
            `UPDATE automation_runs SET status = $4, summary = $5, finished_at = NOW(),
                    error = $6, error_class = $7, outcome_json = NULL, callback_token_hash = NULL,
                    awaiting_step_id = NULL, awaiting_step_expires_at = NULL, wait_retry_at = NULL
              WHERE id = $1 AND status = $2 AND awaiting_step_id = $3
                AND (NOT $8::boolean OR (status = 'awaiting_callback' AND awaiting_step_expires_at <= clock_timestamp()))
              RETURNING *`,
            [id, status, stepId, terminal, summary, expired ? summary : null, expired ? 'callback_expired' : null, expired]);
        if (!rows.length) return null;
        const tx = makePauseRowStore(client);
        await tx.closeAwaitingStepRow(id, stepId, status, terminal);
        await tx.endFormSessionForRun(id);
        return rowToRun(rows[0]);
    });
}

module.exports = { replaceCallbackToken, liveCallback, claimDueWaits, closeDurableWait };
