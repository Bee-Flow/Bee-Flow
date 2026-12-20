// @typecheck strict
'use strict';

const crypto = require('node:crypto');
const { encryptValue, decryptValue } = require('../configEncryption');
/**
 * The form a header token is stored as: its sha256 (hex). The same as
 * usecases/automation/webhookSignature.js hashWebhookToken, which the inbound
 * check compares with (webhooks.secret.test.js holds the two together).
 * @param {string} token
 */
const hashWebhookToken = (token) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

/**
 * @param {unknown} mode
 * @returns {'hmac' | 'header_token'}
 */
const authModeOf = (mode) => (mode === 'header_token' ? 'header_token' : 'hmac');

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

module.exports = { hashWebhookToken, authModeOf, newSealedSecret, seal, openSecret };
