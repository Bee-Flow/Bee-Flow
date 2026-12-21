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
 * @returns {Promise<{ stepId: string | null, tokenHash: string } | null>}
 */
async function liveCallback(id) {
    await initDB();
    const { rows } = await pool.query(
        `SELECT CASE WHEN status = 'awaiting_callback' THEN awaiting_step_id END AS awaiting_step_id,
                callback_token_hash FROM automation_runs
          WHERE id = $1 AND callback_token_hash IS NOT NULL AND cancel_requested IS NOT TRUE
            AND (status = 'running' OR (status = 'awaiting_callback' AND awaiting_step_expires_at > clock_timestamp()))`, [id]);
    const row = rows[0];
    return row ? { stepId: row.awaiting_step_id, tokenHash: row.callback_token_hash } : null;
}

/** The retry date is a short lease for the timer sweep only. A crashed
 * worker leaves a due wait available to another worker after one minute.
 * Requeue failures by their next attempt time so a repeatedly failing
 * backlog cannot starve newer timers or expired callbacks. Return the
 * precise database lease so a stale refusal cannot close a new claim.
 * @returns {Promise<Array<{ id: string, stepId: string, status: WaitStatus, lease: string }>>}
 */
async function claimDueWaits() {
    await initDB();
    const { rows } = await pool.query(
        `WITH due AS (
            SELECT id FROM automation_runs
            WHERE status IN ('awaiting_time', 'awaiting_callback')
              AND awaiting_step_expires_at <= NOW()
              AND (wait_retry_at IS NULL OR wait_retry_at <= NOW())
            ORDER BY COALESCE(wait_retry_at, awaiting_step_expires_at), id LIMIT 25 FOR UPDATE SKIP LOCKED
        ) UPDATE automation_runs r SET wait_retry_at = NOW() + INTERVAL '1 minute'
            FROM due WHERE r.id = due.id
            RETURNING r.id, r.awaiting_step_id, r.status, r.wait_retry_at::text AS lease`);
    return rows.map(r => ({ id: r.id, stepId: r.awaiting_step_id, status: r.status, lease: r.lease }));
}

/**
 * @param {string} id
 * @param {string} stepId
 * @param {WaitStatus} status
 * @param {boolean} [expired]
 */
async function closeDurableWait(id, stepId, status, expired = false) {
    return finishWait(id, stepId, status, expired
        ? { reason: 'expiry', code: 'callback_expired', summary: 'The external callback did not arrive in time.' }
        : { reason: 'cancel', code: null, summary: 'Wait cancelled.' });
}

/**
 * Refuse only the attempt that actually failed. A rotated callback,
 * expired token, replaced timer lease or completed handoff wins the race.
 * @param {import('../../core/automationModel/durableWait.mts').WaitHandoff} wait
 * @param {{ code: string, summary: string }} refusal
 * @param {string|null} lease
 */
async function refuseDurableWait(wait, refusal, lease) {
    return wait.kind === 'callback'
        ? finishWait(wait.id, wait.stepId, 'awaiting_callback', { ...refusal, reason: 'callback', tokenHash: wait.tokenHash })
        : finishWait(wait.id, wait.stepId, 'awaiting_time', { ...refusal, reason: 'time', lease });
}

/**
 * @param {string} id
 * @param {string} stepId
 * @param {WaitStatus} status
 * @param {{ reason: 'cancel'|'expiry'|'time'|'callback', code: string|null, summary: string,
 *           tokenHash?: string, lease?: string|null }} result
 */
async function finishWait(id, stepId, status, result) {
    if (!stepId || (status !== 'awaiting_callback' && status !== 'awaiting_time')) return null;
    await initDB();
    const { reason, code, summary } = result;
    const terminal = reason === 'cancel' ? 'cancelled' : 'error';
    return withTransaction(async client => {
        const { rows } = await client.query(
            `UPDATE automation_runs SET status = $4, summary = $5, finished_at = NOW(),
                    error = $6, error_class = $7, outcome_json = NULL, callback_token_hash = NULL,
                    awaiting_step_id = NULL, awaiting_step_expires_at = NULL, wait_retry_at = NULL
              WHERE id = $1 AND status = $2 AND awaiting_step_id = $3
                AND ($8::text = 'cancel'
                  OR ($8 = 'expiry' AND status = 'awaiting_callback' AND awaiting_step_expires_at <= clock_timestamp())
                  OR ($8 = 'time' AND wait_retry_at = $9::timestamptz AND awaiting_step_expires_at <= clock_timestamp())
                  OR ($8 = 'callback' AND callback_token_hash = $10 AND awaiting_step_expires_at > clock_timestamp()))
              RETURNING *`,
            [id, status, stepId, terminal, summary, code ? summary : null, code, reason, result.lease ?? null, result.tokenHash ?? null]);
        if (!rows.length) return null;
        const tx = makePauseRowStore(client);
        await tx.closeAwaitingStepRow(id, stepId, status, terminal);
        await tx.endFormSessionForRun(id);
        return rowToRun(rows[0]);
    });
}

module.exports = { replaceCallbackToken, liveCallback, claimDueWaits, closeDurableWait, refuseDurableWait };
