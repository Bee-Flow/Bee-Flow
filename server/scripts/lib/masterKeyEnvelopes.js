// @typecheck
'use strict';

/**
 * Envelope helpers and the pass runner of scripts/rotateMasterKey.js, moved
 * here verbatim to keep that script under the file-size budget. No database,
 * no side effects: server/stores/keyRotationEnvelopes.test.js pins every
 * derivation here against the store modules it mirrors.
 */

const crypto = require('crypto');

const ORG_KEY_PREFIX_RE = /^org_([^_]+)_/;

function inferOrgIdFromKey(key) {
    const m = key && key.match(ORG_KEY_PREFIX_RE);
    return m ? m[1] : null;
}

function deriveKey(master, orgId = null) {
    const info = orgId
        ? `beeflow:config-secrets:v1:${orgId}`
        : 'beeflow:config-secrets:v1';
    return crypto.createHmac('sha256', master).update(info).digest();
}

// ── Sibling envelope schemes ────────────────────────────────────────
// Must stay byte-identical to their source modules, or a rotation writes
// ciphertext the app can't read. Pinned by server/stores/keyRotationEnvelopes.test.js.

// server/stores/orgVault.js — integration_connections + automation_credentials.
const ORG_VAULT_TAG = 'routine-vault-v1';
const DEFAULT_ORG_SENTINEL = '__default_org__';
function deriveOrgVaultKey(master, orgId) {
    return crypto.createHmac('sha256', master)
        .update(`beeflow:routine-vault:v1:org:${orgId}`)
        .digest();
}
// What builds from 2026-10-04 until the fix derived (orgVault.js MISDERIVED_LABEL).
// Read-only: a row sealed that way is rotated onto the right label.
function deriveMisderivedOrgVaultKey(master, orgId) {
    return crypto.createHmac('sha256', master)
        .update(`beeflow:automation-vault:v1:org:${orgId}`)
        .digest();
}

// server/stores/userStore.js — users."appPassword".
const APP_PWD_TAG = 'appcred-v1';
function deriveAppPwdKey(master) {
    return crypto.createHmac('sha256', master).update('beeflow:app-password:v1').digest();
}
// Pre-domain-separation derivation, kept so v1 rows rotate straight to v2.
function deriveLegacyAppPwdKey(master) {
    return crypto.createHash('sha256').update(master).digest();
}

function encryptTagged(plaintext, key, tag) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return JSON.stringify({
        _encrypted: tag,
        iv: iv.toString('hex'),
        authTag: cipher.getAuthTag().toString('hex'),
        data: enc.toString('hex'),
    });
}

function tryDecrypt(envelope, key) {
    try {
        const iv = Buffer.from(envelope.iv, 'hex');
        const authTag = Buffer.from(envelope.authTag, 'hex');
        const data = Buffer.from(envelope.data, 'hex');
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(authTag);
        return decipher.update(data) + decipher.final('utf8');
    } catch (_) {
        return null;
    }
}

function encrypt(plaintext, key, orgId = null) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const env = {
        _encrypted: 'config-v1',
        iv: iv.toString('hex'),
        authTag: authTag.toString('hex'),
        data: enc.toString('hex'),
    };
    if (orgId) env.keyContext = orgId;
    return JSON.stringify(env);
}

/**
 * Pending events may be large and have never had a plaintext format.
 * Keep the organisation context and the opaque binding in the message.
 * A restart can see a mixture of keys. Never log event or account data.
 * @param {{ query: (sql: string, params: unknown[]) => Promise<{rows: any[], rowCount: number | null}> }} db
 * @param {string} oldMaster
 * @param {string} newMaster
 */
async function rotateAutomationEvents(db, oldMaster, newMaster) {
    const counts = { rotated: 0, alreadyNew: 0, unreadable: 0 };
    let cursor = null;
    for (;;) {
        const { rows } = await db.query(
            `SELECT d.id::text AS id, sealed_payload FROM automation_event_deliveries d
              WHERE ($1::bigint IS NULL OR d.id > $1::bigint)
              ORDER BY d.id LIMIT 32`, [cursor]);
        if (!rows.length) return counts;
        for (const row of rows) {
            cursor = row.id;
            let box;
            try { box = JSON.parse(row.sealed_payload); } catch { box = null; }
            if (box?._encrypted !== 'config-v1' || !/^[a-f0-9]{32}$/.test(box.authTag)
                || !/^[a-f0-9]{24}$/.test(box.iv) || typeof box.data !== 'string'
                || box.data.length % 2 || !/^[a-f0-9]+$/.test(box.data)
                || (box.keyContext !== undefined && (typeof box.keyContext !== 'string' || !box.keyContext))) {
                counts.unreadable++;
                continue;
            }
            const org = box.keyContext ?? null;
            const value = tryDecrypt(box, deriveKey(oldMaster, org));
            const key = deriveKey(newMaster, org);
            if (value === null) {
                if (tryDecrypt(box, key) === null) counts.unreadable++;
                else counts.alreadyNew++;
                continue;
            }
            const written = await db.query(
                `UPDATE automation_event_deliveries SET sealed_payload = $1
                  WHERE id = $2 AND sealed_payload = $3`, [encrypt(value, key, org), row.id, row.sealed_payload]);
            if (written.rowCount !== 1) throw new Error('The event queue changed during rotation');
            counts.rotated++;
        }
    }
}

// A pass that finds its table/column absent (older schema) has nothing to
// rotate and is skipped quietly. ANY other error (dropped connection, statement
// timeout, a failing UPDATE) means rows were left under the OLD master: the
// pass is counted as aborted and the script must exit non-zero, or the operator
// promotes NEW over a table split across two masters.
// pg codes: 42P01 undefined_table, 42703 undefined_column.
function isMissingSchemaError(e) {
    return !!e && (e.code === '42P01' || e.code === '42703');
}

function createPassRunner(logger = console) {
    const state = { aborted: 0, abortedLabels: [] };
    async function runPass(label, fn) {
        try {
            await fn();
        } catch (e) {
            if (isMissingSchemaError(e)) {
                logger.log(`[rotate] ${label}: not present on this schema, skipped.`);
                return;
            }
            logger.error(`[rotate] ${label} pass ABORTED mid-rotation: ${e && e.message}`);
            state.aborted++;
            state.abortedLabels.push(label);
        }
    }
    return { runPass, state };
}

// The CLI exposes only the helpers that are part of its tested public API.
const rotationHelpers = {
    deriveKey,
    deriveOrgVaultKey,
    deriveAppPwdKey,
    deriveLegacyAppPwdKey,
    encryptTagged,
    tryDecrypt,
    ORG_VAULT_TAG,
    APP_PWD_TAG,
    DEFAULT_ORG_SENTINEL,
    isMissingSchemaError,
    createPassRunner,
    rotateAutomationEvents,
};

module.exports = { ...rotationHelpers, rotationHelpers, inferOrgIdFromKey, deriveMisderivedOrgVaultKey, encrypt };
