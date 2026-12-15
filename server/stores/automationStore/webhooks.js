// @typecheck strict
/**
 * webhooks.js — automationStore aggregate (§WS5, extracted verbatim).
 */

const crypto = require('crypto');
const { HttpError } = require('../../shared/httpErrors');
const { initDB, run, getOne, getAll } = require('./core');
const { rowToAutomation } = require('./rowMappers');
const { bestEffort } = require('../../utils/bestEffort');
const { encryptValue, decryptValue } = require('../configEncryption');
const { automationWebhookLimits } = require('./webhookPolicy.mts');

/**
 * The form a header token is stored as: its sha256 (hex). The same as
 * usecases/automation/webhookSignature.js hashWebhookToken, which the inbound
 * check compares with (webhooks.secret.test.js holds the two together).
 * @param {string} token
 */
const hashWebhookToken = (token) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

/** The two ways a caller proves itself; 'hmac' is the default. */
const WEBHOOK_AUTH_MODES = Object.freeze(['hmac', 'header_token']);
/**
 * @param {unknown} mode
 * @returns {'hmac' | 'header_token'}
 */
const authModeOf = (mode) => (mode === 'header_token' ? 'header_token' : 'hmac');

// ── Webhooks ──────────────────────────────────────────
//
// THE SECRET is stored sealed (stores/configEncryption.js), under the
// organisation of the automation. It leaves this file in clear twice: to the
// owner, once, when a webhook is created or its secret rotated, and to the
// inbound route for the signature check (getWebhook). A value from before
// sealing is read as it is until the boot pass seals it
// (migrations/automation-webhook-secret-sealed-2026-11.js).
//
// A ROTATION keeps the address and replaces the secret. The one before moves
// to prev_secret and still verifies until prev_valid_until
// (AUTOMATION_WEBHOOK_ROTATION_OVERLAP_SECONDS; 0 = it stops at once), so a
// sender can be moved over without a gap. One previous secret at a time: a
// second rotation inside the overlap ends the first one's.
//
// THE AUTH MODE (auth_mode, migrations/automation-webhook-auth-mode-2026-11.js)
// is 'hmac' (the caller signs; the default) or 'header_token' (the caller sends
// a fixed token in a header). For a header token the secret column holds the
// sha256 of the token, sealed the same way; the token itself is returned once,
// as `secret`, and never stored. Rotation works the same for both modes.

/**
 * A new secret, sealed for the automation's organisation: the signing secret
 * itself, or for a header token its sha256.
 * @param {string | null | undefined} orgId
 * @param {'hmac' | 'header_token'} authMode
 */
function newSealedSecret(orgId, authMode) {
    const secret = crypto.randomBytes(32).toString('hex');
    return { secret, sealed: seal(authMode === 'header_token' ? hashWebhookToken(secret) : secret, orgId) };
}

/**
 * @param {string} secret
 * @param {string | null | undefined} orgId
 */
const seal = (secret, orgId) => String(/** @type {(plain: string, orgId: string | null) => string} */ (encryptValue)(secret, orgId || null));

/** @param {unknown} v  a timestamp column */
const iso = (v) => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));

/**
 * A stored secret in clear; null when it cannot be read.
 * @param {unknown} stored
 * @returns {string | null}
 */
function openSecret(stored) {
    if (typeof stored !== 'string' || !stored) return null;
    const plain = decryptValue(stored);
    return typeof plain === 'string' && plain ? plain : null;
}

/**
 * A new webhook. `secret` in the answer is what the caller needs, shown once:
 * the signing secret, or for 'header_token' the token.
 * @param {string} automationId
 * @param {string | null} [triggerStepId]
 * @param {{ authMode?: 'hmac' | 'header_token' }} [options]
 */
async function createWebhook(automationId, triggerStepId = null, { authMode = 'hmac' } = {}) {
    await initDB();
    // Keep addresses unguessable as well as authenticating every delivery.
    // 192 bits of entropy (was 96). Both lengths stay valid: TEXT PK with
    // exact lookup, so pre-existing 24-hex slugs keep working.
    const id = crypto.randomBytes(24).toString('hex');
    const mode = authModeOf(authMode);
    const owner = await getOne('SELECT organization_id FROM automations WHERE id = $1', [automationId]);
    const { secret, sealed } = newSealedSecret(owner?.organization_id, mode);
    await run(
        `INSERT INTO automation_webhooks (id, automation_id, secret, trigger_step_id, auth_mode) VALUES ($1, $2, $3, $4, $5)`,
        [id, automationId, sealed, triggerStepId, mode],
    );
    return { id, automationId, secret, triggerStepId, authMode: mode };
}

/**
 * The webhook an inbound address names, with what a delivery is checked
 * against: for 'hmac' its secret in clear (null when the stored value cannot
 * be read: nothing verifies against it) and, while a rotation's overlap lasts,
 * the secret from before it; for 'header_token' the same two as token hashes
 * (tokenHash, previousTokenHash), and no signing secret.
 * @param {string} id
 */
async function getWebhook(id) {
    await initDB();
    const r = await getOne('SELECT *, (prev_valid_until > NOW()) AS prev_live FROM automation_webhooks WHERE id = $1', [id]);
    if (!r) return null;
    const authMode = authModeOf(r.auth_mode);
    const current = openSecret(r.secret);
    const previous = r.prev_live ? openSecret(r.prev_secret) : null;
    const token = authMode === 'header_token';
    return {
        id: r.id, automationId: r.automation_id, authMode,
        secret: token ? null : current, previousSecret: token ? null : previous,
        tokenHash: token ? current : null, previousTokenHash: token ? previous : null,
        allowMethods: r.allow_methods, lastSeenAt: r.last_seen_at, triggerStepId: r.trigger_step_id ?? null,
    };
}

/**
 * The webhooks of an automation, for its owner: never a secret.
 * `previousValidUntil` is set while the secret from before the last rotation still verifies.
 * @param {string} automationId
 */
async function getWebhooksForAutomation(automationId) {
    await initDB();
    const rows = await getAll(
        `SELECT id, automation_id, allow_methods, last_seen_at, created_at, trigger_step_id, auth_mode,
                CASE WHEN prev_secret IS NOT NULL AND prev_valid_until > NOW() THEN prev_valid_until END AS prev_valid_until
           FROM automation_webhooks WHERE automation_id = $1 ORDER BY created_at DESC, id DESC`,
        [automationId],
    );
    return rows.map(r => ({
        id: r.id, automationId: r.automation_id, allowMethods: r.allow_methods, lastSeenAt: r.last_seen_at, createdAt: r.created_at,
        triggerStepId: r.trigger_step_id ?? null, previousValidUntil: iso(r.prev_valid_until), authMode: authModeOf(r.auth_mode),
    }));
}

/**
 * Lock the address after its automation. A valid signature may have been
 * checked before a rotation, deletion or publication committed. Verify the
 * credential still belongs to this exact entry point, including overlap.
 * The claim and last-seen time roll back if the run insert fails.
 * @param {import('pg').PoolClient} db
 * @param {import('./runs').CreateRunArgs} args
 * @param {import('../../usecases/automation/webhookReceive.mts').WebhookAdmission} admission
 */
async function admitWebhook(db, args, admission) {
    if (args.triggerKind !== 'webhook' || args.isTest || args.formLease || args.handoff) return false;
    if (admission.triggerStepId && args.rootStepId !== admission.triggerStepId) return false;
    const { rows } = await db.query(
        `SELECT secret, prev_secret, prev_valid_until > clock_timestamp() AS prev_live
           FROM automation_webhooks
          WHERE id = $1 AND automation_id = $2 AND auth_mode = $3
            AND trigger_step_id IS NOT DISTINCT FROM $4 FOR UPDATE`,
        [admission.id, args.automationId, admission.mode, admission.triggerStepId]);
    const row = rows[0];
    if (!row) return false;
    const keys = [openSecret(row.secret), row.prev_live ? openSecret(row.prev_secret) : null];
    if (!keys.some(key => key && hashWebhookToken(key) === admission.credentialHash)) return false;
    if (admission.nonce) await claimWebhookNonce(db, admission.nonce, admission.retain);
    else if (admission.mode !== 'header_token') return false;
    await db.query('UPDATE automation_webhooks SET last_seen_at = clock_timestamp() WHERE id = $1', [admission.id]);
    return true;
}

/**
 * All deliveries to one address hold the same row lock. Check BOTH key
 * formats even when the sender has changed timestamp mode. Expire just
 * this key here. The retention job sweeps the rest outside the hot path.
 * @param {import('pg').PoolClient} db
 * @param {string} nonce
 * @param {boolean} retain
 */
async function claimWebhookNonce(db, nonce, retain) {
    const keys = [nonce, RETAINED_PREFIX + nonce];
    const days = retainedNonceDays();
    await db.query(
        `DELETE FROM automation_webhook_seen_nonces
          WHERE (nonce = $1 AND seen_at < NOW() - INTERVAL '24 hours')
             OR (nonce = $2 AND $3::int > 0 AND seen_at < NOW() - ($3::int * INTERVAL '1 day'))`,
        [...keys, days]);
    const result = await db.query(
        `INSERT INTO automation_webhook_seen_nonces (nonce)
         SELECT $3::text WHERE NOT EXISTS (SELECT 1 FROM automation_webhook_seen_nonces WHERE nonce IN ($1, $2))
         ON CONFLICT DO NOTHING RETURNING nonce`,
        [...keys, retain ? keys[1] : keys[0]]);
    if (!result.rows.length) throw new HttpError(401, 'webhook_replay', 'Replayed nonce');
}

/**
 * Rotate the secret of a webhook (the signing secret, or for 'header_token'
 * the token). The webhook's URL and mode stay the same and
 * the new secret verifies from the next inbound request. The secret from
 * before still verifies for `overlapSeconds` (the operator's
 * AUTOMATION_WEBHOOK_ROTATION_OVERLAP_SECONDS by default; 0 = it stops at
 * once). The new secret is returned here, once.
 * @param {string} webhookId
 * @param {string} automationId
 * @param {{ overlapSeconds?: number }} [options]
 */
async function rotateWebhookSecret(webhookId, automationId, { overlapSeconds = automationWebhookLimits().rotationOverlapSeconds } = {}) {
    await initDB();
    const current = await getOne(
        `SELECT w.secret, w.auth_mode, a.organization_id FROM automation_webhooks w LEFT JOIN automations a ON a.id = w.automation_id
          WHERE w.id = $1 AND w.automation_id = $2`,
        [webhookId, automationId],
    );
    if (!current) return null;
    const authMode = authModeOf(current.auth_mode);
    const { secret: newSecret, sealed } = newSealedSecret(current.organization_id, authMode);
    // The previous secret (for a header token: its hash) is sealed again here, so the column never holds a value from before sealing.
    const before = overlapSeconds > 0 ? openSecret(current.secret) : null;
    const { rows } = await run(
        `UPDATE automation_webhooks
            SET secret = $1, prev_secret = $2,
                prev_valid_until = CASE WHEN $2::text IS NULL THEN NULL ELSE NOW() + ($3::int * INTERVAL '1 second') END
          WHERE id = $4 AND automation_id = $5 AND secret = $6
      RETURNING prev_valid_until`,
        [sealed, before ? seal(before, current.organization_id) : null, Math.floor(overlapSeconds), webhookId, automationId, current.secret],
    );
    if (!rows || rows.length === 0) return null;
    return { id: webhookId, automationId, secret: newSecret, authMode, previousValidUntil: iso(rows[0].prev_valid_until) };
}

/**
 * @param {string} webhookId
 * @param {string} automationId
 */
async function deleteWebhook(webhookId, automationId) {
    await initDB();
    const { rowCount } = await run(
        `DELETE FROM automation_webhooks WHERE id = $1 AND automation_id = $2`,
        [webhookId, automationId],
    );
    return rowCount > 0;
}

// Nonces under this prefix outlive the 24 h sweep (see checkAndStoreNonce).
const RETAINED_PREFIX = 'keep:';

/**
 * Days a retained nonce is kept (WEBHOOK_UNTIMED_NONCE_RETENTION_DAYS); 0 or
 * unset keeps it for good.
 */
function retainedNonceDays() {
    const n = Number(process.env.WEBHOOK_UNTIMED_NONCE_RETENTION_DAYS);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

async function pruneWebhookNonces() {
    await initDB();
    const days = retainedNonceDays();
    const { rowCount } = await run(
        `DELETE FROM automation_webhook_seen_nonces
          WHERE seen_at < NOW() - INTERVAL '24 hours'
            AND (nonce NOT LIKE 'keep:%' OR ($1::int > 0 AND seen_at < NOW() - ($1::int * INTERVAL '1 day')))`,
        [days]);
    return rowCount ?? 0;
}

/**
 * Record a nonce; false when it was seen before.
 *
 * Ordinary nonces are swept after 24 h. `retain` is for a delivery whose
 * signature carries no timestamp: such a request stays valid indefinitely,
 * so its nonce is kept as long as the request could be sent again (until
 * WEBHOOK_UNTIMED_NONCE_RETENTION_DAYS, when the operator sets one).
 * @param {string} nonce
 * @param {{ retain?: boolean }} [options]
 */
async function checkAndStoreNonce(nonce, { retain = false } = {}) {
    await initDB();
    await pruneWebhookNonces().catch((e) => bestEffort('automationStore/webhooks:nonceGc', e));
    if (retain) {
        // The same nonce stored before it was kept under the prefix.
        const earlier = await getOne(`SELECT 1 AS hit FROM automation_webhook_seen_nonces WHERE nonce = $1`, [nonce]);
        if (earlier) return false;
    }
    try {
        await run(`INSERT INTO automation_webhook_seen_nonces (nonce) VALUES ($1)`, [retain ? RETAINED_PREFIX + nonce : nonce]);
        return true;
    } catch (e) {
        // Only the primary-key violation means "seen before". Any other
        // failure (an outage, a missing table) is not a replay: answering
        // false would refuse a genuine delivery with a 401 its sender does not
        // retry, where an error makes it send the delivery again.
        if (/** @type {{ code?: string }} */ (e)?.code === '23505') return false;
        throw e;
    }
}

/**
 * The live (active, not trashed) automations of one organisation, newest first:
 * the candidates an admin can enable for website forms. `organizationId` null
 * matches automations that carry no organisation. Capped; the caller narrows
 * to those with a webhook trigger.
 * @param {string | null} organizationId
 */
async function listActiveAutomationsOfOrg(organizationId) {
    await initDB();
    const rows = await getAll(
        `SELECT a.* FROM automations a
          WHERE a.organization_id IS NOT DISTINCT FROM $1
            AND COALESCE(a.kind, 'automation') = 'automation'
            AND a.deleted_at IS NULL AND a.is_active = TRUE AND a.is_draft = FALSE
          ORDER BY a.updated_at DESC LIMIT 500`,
        [organizationId || null],
    );
    return rows.map(rowToAutomation);
}

module.exports = { WEBHOOK_AUTH_MODES, listActiveAutomationsOfOrg, createWebhook, getWebhook, getWebhooksForAutomation, admitWebhook, pruneWebhookNonces, rotateWebhookSecret, deleteWebhook, checkAndStoreNonce };
