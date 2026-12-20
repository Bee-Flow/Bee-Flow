// @typecheck strict
'use strict';

// Each address has its own credential. A signed delivery to the preview
// therefore cannot be replayed against production, even before a nonce
// has been used. Rotation of the parent key invalidates the preview.
const { randomBytes } = require('node:crypto');
const { initDB, getOne, run, withTransaction } = require('./core');
const { authModeOf, hashWebhookToken, newSealedSecret, openSecret } = require('./webhookCredentials');
const { draftRevision } = require('../../shared/automation/draftRevision');
const { AUTOMATION_SELECT } = require('./lifecycle');
const { rowToAutomation } = require('./rowMappers');

/**
 * @param {import('pg').PoolClient} db
 * @param {string} id
 * @param {string} revision
 */
async function sameDraft(db, id, revision) {
    const { rows } = await db.query(`${AUTOMATION_SELECT} WHERE a.id = $1 AND a.deleted_at IS NULL FOR UPDATE OF a`, [id]);
    const current = rowToAutomation(rows[0]);
    return !!current && draftRevision(current) === revision;
}

/**
 * @param {{ automationId: string, webhookId: string, revision: string, createdBy: string }} input
 */
async function createWebhookTest({ automationId, webhookId, revision, createdBy }) {
    await initDB();
    return withTransaction(async db => {
        if (!await sameDraft(db, automationId, revision)) return null;
        const { rows } = await db.query(
            `SELECT w.auth_mode, w.secret, a.organization_id FROM automation_webhooks w
              JOIN automations a ON a.id = w.automation_id
             WHERE w.id = $1 AND w.automation_id = $2 FOR UPDATE OF w`, [webhookId, automationId]);
        const parent = rows[0];
        if (!parent) return null;
        const authMode = authModeOf(parent.auth_mode);
        const { secret, sealed } = newSealedSecret(parent.organization_id, authMode);
        const id = 'test_' + randomBytes(24).toString('hex');
        const result = await db.query(
            `INSERT INTO automation_webhook_tests (webhook_id, id, secret, parent_fingerprint, created_by, draft_revision, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + INTERVAL '10 minutes')
             ON CONFLICT (webhook_id) DO UPDATE SET id = EXCLUDED.id, secret = EXCLUDED.secret,
                 parent_fingerprint = EXCLUDED.parent_fingerprint, created_by = EXCLUDED.created_by,
                 draft_revision = EXCLUDED.draft_revision, expires_at = EXCLUDED.expires_at
             RETURNING expires_at`, [webhookId, id, sealed, hashWebhookToken(parent.secret), createdBy, revision]);
        return { id, secret, authMode, expiresAt: result.rows[0].expires_at.toISOString() };
    });
}

/** @param {string} automationId @param {string} webhookId @param {string} id */
async function revokeWebhookTest(automationId, webhookId, id) {
    await initDB();
    const { rowCount } = await run(
        `DELETE FROM automation_webhook_tests t USING automation_webhooks w
          WHERE t.id = $1 AND t.webhook_id = $2 AND w.id = t.webhook_id AND w.automation_id = $3`,
        [id, webhookId, automationId]);
    return !!rowCount;
}

/** @param {string} id */
async function getWebhookTest(id) {
    const row = await getOne(
        `SELECT t.*, w.automation_id, w.trigger_step_id, w.auth_mode, w.secret AS parent_secret
           FROM automation_webhook_tests t JOIN automation_webhooks w ON w.id = t.webhook_id
          WHERE t.id = $1 AND t.expires_at > clock_timestamp()`, [id]);
    if (!row || hashWebhookToken(row.parent_secret) !== row.parent_fingerprint) return null;
    const authMode = authModeOf(row.auth_mode);
    const key = openSecret(row.secret);
    return {
        id: row.webhook_id, automationId: row.automation_id, authMode, triggerStepId: row.trigger_step_id ?? null,
        secret: authMode === 'hmac' ? key : null, tokenHash: authMode === 'header_token' ? key : null,
        testAddress: { id, revision: row.draft_revision, createdBy: row.created_by },
    };
}

/**
 * The caller already holds the automation and webhook locks. Consume only
 * in the same transaction as the dry run INSERT. A replay racing this one
 * must win the same DELETE to start another run.
 * @param {import('pg').PoolClient} db
 * @param {import('./runs').CreateRunArgs} args
 * @param {import('../../usecases/automation/webhookReceive.mts').WebhookAdmission} admission
 * @param {string} parentSecret
 */
async function admitWebhookTest(db, args, admission, parentSecret) {
    const test = admission.testAddress;
    if (!test || !args.isTest || args.mode !== 'dry_run' || !args.automationId || args.startedByUserId !== test.createdBy) return false;
    if (!await sameDraft(db, args.automationId, test.revision)) return false;
    const { rows } = await db.query(
        `SELECT secret FROM automation_webhook_tests
          WHERE id = $1 AND webhook_id = $2 AND parent_fingerprint = $3
            AND draft_revision = $4 AND created_by = $5 AND expires_at > clock_timestamp() FOR UPDATE`,
        [test.id, admission.id, hashWebhookToken(parentSecret), test.revision, test.createdBy]);
    const key = openSecret(rows[0]?.secret);
    if (!key || hashWebhookToken(key) !== admission.credentialHash) return false;
    const result = await db.query('DELETE FROM automation_webhook_tests WHERE id = $1 AND expires_at > clock_timestamp()', [test.id]);
    return result.rowCount === 1;
}

module.exports = { createWebhookTest, revokeWebhookTest, getWebhookTest, admitWebhookTest };
