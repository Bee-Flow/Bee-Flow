// @typecheck strict
'use strict';

/**
 * End the wait and insert the next run in one transaction. Competing tabs,
 * cancellation and deadline cleanup contend on the same paused row. No
 * external call, hook or step may start before that transaction commits.
 *
 * @typedef {{ kind: 'confirm', id: string } | { kind: 'form', id: string, stepId: string } | import('../../core/automationModel/durableWait.mts').WaitHandoff} Handoff
 * @typedef {import('./runs').CreateRunArgs} RunArgs
 */
const { withTransaction } = require('./core');
const { lockDurableWait, finishDurableWait } = require('./waitHandoff.mts');
const { rowToRun } = require('./rowMappers');
const { updateAutomationWith } = require('./automations');

const { requireQueueSpace } = require('./runCapacity');
const { consumeEventDelivery } = require('./eventDeliveries');
const { admitWebhook } = require('./webhooks');
const { ownsFormWork, attachQueuedRun } = require('./queuedForm.mts');

/**
 * @param {import('pg').PoolClient} db
 * @param {RunArgs} args
 */
async function automationStillCurrent(db, { automationId, userId, version, handoff, formLease, eventLease, webhookAdmission, isTest }) {
    const submission = !!eventLease || !!webhookAdmission || (!!formLease && !handoff);
    const current = await db.query(
        `SELECT id FROM automations
          WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
            AND (NOT $3::boolean OR (needs_first_run_confirm AND COALESCE(live_version, version) = $4))
            AND (NOT $5::boolean OR CASE WHEN $6::boolean THEN version = $4
                    ELSE is_active AND NOT is_draft AND COALESCE(live_version, version) = $4 END)
            AND (NOT $7::boolean OR organization_id IS NOT DISTINCT FROM $8::text)
            AND (NOT $9::boolean OR last_status IS DISTINCT FROM 'running')
          FOR UPDATE`,
        [automationId, userId, handoff?.kind === 'confirm', version, submission, !!isTest,
            !!eventLease, eventLease?.organizationId ?? null, !!eventLease?.marker],
    );
    return current.rows.length > 0;
}

/** Lock the actual wait before checking for an already accepted visitor answer.
 * A worker that finds its lease replaced must leave the wait untouched.
 * @param {import('pg').PoolClient} db
 * @param {RunArgs} args
 * @param {Handoff} handoff
 */
async function lockWait(db, args, handoff) {
    if (handoff.kind === 'time' || handoff.kind === 'callback') return lockDurableWait(db, args, handoff);
    const confirming = handoff.kind === 'confirm';
    const page = await db.query(
        `SELECT id FROM automation_runs
          WHERE id = $1 AND automation_id = $2 AND user_id = $3 AND version = $4
            AND status = $5 AND cancel_requested IS NOT TRUE
            AND ($6::text IS NULL OR awaiting_step_id = $6 OR ($7::boolean AND awaiting_step_id IS NULL))
            AND (awaiting_step_expires_at IS NULL OR awaiting_step_expires_at > clock_timestamp())
          FOR UPDATE`,
        [handoff.id, args.automationId, args.userId, args.version, confirming ? 'awaiting_confirm' : 'awaiting_form',
            confirming ? null : handoff.stepId, !!args.formLease],
    );
    if (!page.rows.length) return false;
    if (confirming || args.formLease) return true;
    const reserved = await db.query(
        `SELECT 1 FROM automation_form_sessions WHERE run_id = $1 AND pending_work IS NOT NULL AND pending_work->>'kind' = 'resume'
             AND pending_work->>'parentRunId' = $1 AND expires_at > clock_timestamp() LIMIT 1`,
        [handoff.id]);
    return !reserved.rows.length;
}

/**
 * @param {import('pg').PoolClient} db
 * @param {Handoff} handoff
 * @param {string} id
 */
async function finishParent(db, handoff, id) {
    if (handoff.kind === 'time' || handoff.kind === 'callback') return finishDurableWait(db, handoff, id);
    const summary = handoff.kind === 'confirm' ? `Confirmed — see live run ${id}` : `Continued from the form — see run ${id}`;
    await db.query(
        `UPDATE automation_runs SET status = 'success', finished_at = NOW(), awaiting_step_id = NULL,
                awaiting_step_expires_at = NULL, outcome_json = NULL, summary = $2 WHERE id = $1`,
        [handoff.id, summary]);
}

/** A resume may carry both a form lease and a wait. All other sources
 * must use exactly one admission mechanism. Never acknowledge two.
 * @param {RunArgs} args
 */
function validAdmission({ handoff, formLease, eventLease, webhookAdmission, parentRunId, capacity }) {
    const methods = [handoff || formLease, webhookAdmission, eventLease].filter(Boolean);
    if (!methods.length) return !!capacity;
    if (methods.length !== 1 || (handoff && !handoff.id)) return false;
    if (!handoff) return true;
    if (handoff.kind === 'confirm') return !formLease;
    if (!handoff.stepId || parentRunId !== handoff.id) return false;
    if (handoff.kind === 'form') return true;
    return !formLease && (handoff.kind === 'time' || !!handoff.tokenHash);
}

/** The automation row is locked. A busy slot would have failed the
 * current-version check, leaving the event available for another pass.
 * @param {import('pg').PoolClient} client
 * @param {RunArgs} args
 */
async function acceptEvent(client, args) {
    const { eventLease } = args;
    if (!eventLease) return true;
    const accepted = 'sourceId' in eventLease
        ? await require('./incidents').consumeIncident(client, eventLease, args)
        : await consumeEventDelivery(client, eventLease, args);
    if (!accepted) return false;
    if (eventLease.marker) {
        await client.query(`UPDATE automations SET last_status = 'running', running_instance_id = $2,
            running_started_at = NOW() WHERE id = $1`, [args.automationId, eventLease.marker]);
    }
    return true;
}

/**
 * Lock order for new submissions, continuations and cancellations is
 * automation, waiting run (if any), visitor session (if any). No external
 * request or step starts until the run and session pointer commit together.
 * @param {RunArgs} args
 * @param {typeof import('./runs').createRunWith} insert
 */
async function startGuardedRun(args, insert) {
    const { handoff, formLease } = args;
    if (!validAdmission(args)) return null;
    return withTransaction(async client => {
        if (!await automationStillCurrent(client, args)) return null;
        await requireQueueSpace(client, args);
        if (args.webhookAdmission && !await admitWebhook(client, args, args.webhookAdmission)) return null;
        if (handoff && !await lockWait(client, args, handoff)) return null;
        if (formLease && !await ownsFormWork(client, formLease, args)) return null;
        if (handoff?.kind === 'confirm') {
            const cleared = await updateAutomationWith(client, args.automationId, { needsFirstRunConfirm: false }, args.startedByUserId || null);
            if (!cleared) throw new Error('Could not complete the first-run confirmation.');
        }
        if (!await acceptEvent(client, args)) return null;
        const id = await insert((sql, values) => client.query(sql, values), args);
        await require('./queueRecovery').saveQueueInput(client, id, args);
        if (formLease) await attachQueuedRun(client, formLease, id, !!handoff);
        if (handoff) await finishParent(client, handoff, id);
        const { rows } = await client.query('SELECT * FROM automation_runs WHERE id = $1', [id]);
        return rowToRun(rows[0]);
    });
}

module.exports = { startGuardedRun };
