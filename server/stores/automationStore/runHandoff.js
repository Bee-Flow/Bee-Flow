// @typecheck strict
'use strict';

/**
 * End the wait and insert the next run in one transaction. Competing tabs,
 * cancellation and deadline cleanup contend on the same paused row. No
 * external call, hook or step may start before that transaction commits.
 *
 * @typedef {{ kind: 'confirm', id: string } | { kind: 'form', id: string, stepId: string }} Handoff
 * @typedef {import('./runs').CreateRunArgs} RunArgs
 */
const { withTransaction } = require('./core');
const { rowToRun } = require('./rowMappers');
const { updateAutomationWith } = require('./automations');

/**
 * @param {RunArgs} args
 * @param {typeof import('./runs').createRunWith} insert
 */
async function startAfterPause(args, insert) {
    const { handoff, automationId, userId, version, startedByUserId } = args;
    if (!handoff?.id) return null;
    const confirming = handoff.kind === 'confirm';
    if (!confirming && (!handoff.stepId || args.parentRunId !== handoff.id)) return null;
    return withTransaction(async client => {
        // Acquire locks in automation → run order. A transfer, deletion or a
        // new publication cannot promote an older preview with other rights.
        const current = await client.query(
            `SELECT id FROM automations
              WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
                AND (NOT $3::boolean OR (needs_first_run_confirm AND COALESCE(live_version, version) = $4))
              FOR UPDATE`,
            [automationId, userId, confirming, version],
        );
        if (!current.rows.length) return null;
        const claimed = await client.query(
            `UPDATE automation_runs SET status = 'success', finished_at = NOW(), awaiting_step_id = NULL,
                    awaiting_step_expires_at = NULL, outcome_json = NULL
              WHERE id = $1 AND automation_id = $2 AND user_id = $3 AND version = $4
                AND status = $5 AND ($6::text IS NULL OR awaiting_step_id = $6)
                AND (awaiting_step_expires_at IS NULL OR awaiting_step_expires_at > clock_timestamp())
              RETURNING id`,
            [handoff.id, automationId, userId, version,
                confirming ? 'awaiting_confirm' : 'awaiting_form', confirming ? null : handoff.stepId],
        );
        if (!claimed.rows.length) return null;
        if (confirming) {
            const cleared = await updateAutomationWith(client, automationId, { needsFirstRunConfirm: false }, startedByUserId || null);
            if (!cleared) throw new Error('Could not complete the first-run confirmation.');
        }
        const id = await insert((sql, values) => client.query(sql, values), args);
        const summary = confirming ? `Confirmed — see live run ${id}` : `Continued from the form — see run ${id}`;
        await client.query('UPDATE automation_runs SET summary = $2 WHERE id = $1', [handoff.id, summary]);
        const { rows } = await client.query('SELECT * FROM automation_runs WHERE id = $1', [id]);
        return rowToRun(rows[0]);
    });
}

module.exports = { startAfterPause };
