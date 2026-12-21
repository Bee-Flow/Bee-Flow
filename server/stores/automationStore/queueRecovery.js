// @typecheck strict
'use strict';

const { randomUUID } = require('node:crypto');
const { initDB, pool, withTransaction } = require('./core');
const { rowToRun } = require('./rowMappers');
const { encryptValue, decryptValue } = require('../configEncryption');

const MAX_ATTEMPTS = 3;

/** @param {{ trigger_kind: string, parent_run_id: string|null, started_by_user_id: string|null }} row */
function isEventAdmission(row) {
    return ['app_event', 'incident'].includes(row.trigger_kind) && !row.parent_run_id && !row.started_by_user_id;
}

/** @typedef {{marker: string, runOrgId: string|null, headers: Record<string,string>|null,
 * stepId: string|null, decision: Record<string,unknown>|null}} QueueInput */

/** The transaction already holds the automation lock and owns this new row.
 * Only the missing inputs are sealed. Headers are the runner's selected fields;
 * no original request, signing credentials or callback token belongs here.
 * @param {import('pg').PoolClient} client @param {string} id
 * @param {import('./runs').CreateRunArgs} args */
async function saveQueueInput(client, id, args) {
    if (!args.queueInput || args.isTest || args.mode !== 'live') return;
    const { marker, runOrgId, headers, stepId, decision } = args.queueInput;
    const { rows } = await client.query('SELECT organization_id FROM automations WHERE id = $1', [args.automationId]);
    const org = rows[0].organization_id ?? null;
    const binding = [id, args.automationId, args.userId, org, args.version, args.parentRunId ?? null];
    const sealed = encryptValue(JSON.stringify({ binding, runOrgId, headers, stepId, decision }), runOrgId);
    await client.query('UPDATE automation_runs SET queue_input = $2, queue_marker = $3 WHERE id = $1', [id, sealed, marker]);
}

const eligible = `status = 'queued' AND queue_input IS NOT NULL AND queue_attempt < ${MAX_ATTEMPTS}
    AND cancel_requested IS NOT TRUE AND mode = 'live' AND is_test IS NOT TRUE
    AND COALESCE(last_heartbeat_at, started_at) < NOW() - ($1::int * INTERVAL '1 millisecond')`;

/** Recheck under the same lock order as admission. Advance the attempt before
 * retiring only this row's marker. A delayed worker can no longer dequeue it.
 * @param {number} staleMs @param {string} id @param {string} automationId */
async function claimQueuedRun(staleMs, id, automationId) {
    return withTransaction(async client => {
        const { rows: owners } = await client.query(
            'SELECT user_id, organization_id, deleted_at FROM automations WHERE id = $1 FOR UPDATE', [automationId]);
        const { rows } = await client.query(
            `UPDATE automation_runs SET queue_attempt = queue_attempt + 1, last_heartbeat_at = NOW()
              WHERE ${eligible} AND id = $2 AND automation_id = $3 RETURNING *`, [staleMs, id, automationId]);
        const row = rows[0];
        if (!row) return null;
        const owner = owners[0];
        const marker = randomUUID();
        const binding = [id, automationId, row.user_id, owner?.organization_id ?? null, row.version, row.parent_run_id];
        const plain = decryptValue(row.queue_input);
        const input = plain && plain !== row.queue_input ? JSON.parse(plain) : null;
        if (!owner || owner.deleted_at || owner.user_id !== row.user_id || !input ||
            (row.trigger_kind === 'incident' && !await require('./incidents').incidentStillRouted(client, row)) ||
            JSON.stringify(input.binding) !== JSON.stringify(binding)) {
            // Invalidate a moved or unreadable receipt. The ordinary reaper
            // reports it as failed, never execute it in another organisation.
            await retireMarker(client, automationId, row.queue_marker);
            await client.query('UPDATE automation_runs SET queue_input = NULL, queue_marker = NULL, last_heartbeat_at = $2 WHERE id = $1',
                [id, row.started_at]);
            return null;
        }
        const run = rowToRun(row);
        if (!run) return null;
        // A serial delivery reserved its slot at admission. Rotate that
        // reservation atomically so a later event cannot overtake it while
        // the new worker is loading the definition and checking access.
        if (isEventAdmission(row)) {
            await client.query(
                `UPDATE automations SET running_instance_id = $3, running_started_at = NOW()
                  WHERE id = $1 AND running_instance_id = $2 AND last_status = 'running'`, [automationId, row.queue_marker, marker]);
        } else {
            await retireMarker(client, automationId, row.queue_marker);
        }
        await client.query('UPDATE automation_runs SET queue_marker = $2 WHERE id = $1', [id, marker]);
        return { run, attempt: Number(row.queue_attempt), marker,
            runOrgId: input.runOrgId, headers: input.headers, stepId: input.stepId, decision: input.decision };
    });
}

/** @param {import('pg').PoolClient} client @param {string} id @param {string} marker */
async function retireMarker(client, id, marker) {
    await client.query(
        `UPDATE automations SET last_status = NULL, running_instance_id = NULL, running_started_at = NULL
          WHERE id = $1 AND running_instance_id = $2 AND last_status = 'running'`, [id, marker]);
}

/** @param {number} staleMs */
async function recoverableRuns(staleMs) {
    await initDB();
    const { rows } = await pool.query(
        `SELECT id, automation_id FROM automation_runs WHERE ${eligible}
         ORDER BY COALESCE(last_heartbeat_at, started_at), id LIMIT 20`, [staleMs]);
    return rows;
}

/** @typedef {NonNullable<Awaited<ReturnType<typeof claimQueuedRun>>>} QueueClaim */
module.exports = { saveQueueInput, claimQueuedRun, recoverableRuns, MAX_ATTEMPTS };
