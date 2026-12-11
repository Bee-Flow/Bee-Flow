// @typecheck strict
/**
 * The OAuth tokens of a support inbox (stores/supportInboxStore.js), sealed
 * and opened. Kept apart from the store so it stays within the file-size budget.
 */

const { pool } = require('../db');
const log = require('../telemetry/log');
const orgVault = require('./orgVault');
const { createSecretBox } = require('../utils/secretBox');

// ── Token encryption ────────────────────────────────────────────────────────
// The OAuth tokens are sealed with the org vault (stores/orgVault.js): a key
// derived from MASTER_ENCRYPTION_KEY per organisation, the chain every other
// stored credential is on, so scripts/rotateMasterKey.js rotates them too.
//
// Tokens written before were sealed by utils/secretBox under a key derived from
// SESSION_SECRET (`iv:tag:hex`, never JSON). While the crypto transition window
// is open (security/cryptoTransition.mts) such a value is still read, counted as
// `legacy_envelope_read`, and sealed again under the vault by the reader
// (getInboxWithTokens) and by the boot migration support-inbox-tokens-vault-2026-12.

/** @type {ReturnType<typeof createSecretBox> | null} */
let _legacyBox = null;
/** The SESSION_SECRET box the tokens were sealed with before, or null without that secret. */
function legacyTokenBox() {
    const secret = process.env.SESSION_SECRET;
    if (!secret || secret.length < 32) return null;
    _legacyBox ??= createSecretBox(secret, 'support-inbox-salt', { logPrefix: '[SupportInboxStore]' });
    return _legacyBox;
}

/**
 * Whether a stored token value is in the SESSION_SECRET format (not a vault envelope).
 * @param {unknown} blob
 */
const isLegacyTokenBlob = (blob) => typeof blob === 'string' && blob !== '' && !blob.trimStart().startsWith('{');

/**
 * @param {Record<string, unknown>} tokens
 * @param {string} organizationId
 * @returns {string}
 */
function encryptTokens(tokens, organizationId) {
    if (!organizationId) throw new Error('[SupportInboxStore] an organisation is required to seal mailbox tokens');
    return /** @type {string} */ (orgVault.encryptJSON(tokens, organizationId));
}

/**
 * The tokens of a stored value, or null when it does not open.
 * @param {string | null | undefined} blob
 * @param {string} organizationId
 * @returns {Record<string, unknown> | null}
 */
function decryptTokens(blob, organizationId) {
    if (!blob) return null;
    if (!isLegacyTokenBlob(blob)) return orgVault.decryptJSON(blob, organizationId);
    const transition = require('../security/cryptoTransition.mts');
    if (!transition.isFallbackOpen()) {
        log.error('[SupportInboxStore] mailbox tokens in the old format after the transition window; reconnect the mailbox');
        return null;
    }
    const box = legacyTokenBox();
    const tokens = box ? box.decrypt(blob) : null;
    if (tokens !== null) transition.noteLegacyUse('legacy_envelope_read', 'support_inbox_tokens');
    return tokens;
}

/**
 * Seal a row's old-format tokens under the vault. Compare-and-set on the stored
 * value, so a token refresh that wrote in between is never overwritten.
 * @param {{ id: string, organization_id: string }} row
 * @param {string} oldBlob
 * @param {Record<string, unknown>} tokens
 * @returns {Promise<boolean>} whether the row was rewritten
 */
async function resealLegacyTokens(row, oldBlob, tokens) {
    const res = await pool.query(
        'UPDATE support_inboxes SET encrypted_tokens = $1 WHERE id = $2 AND encrypted_tokens = $3',
        [encryptTokens(tokens, row.organization_id), row.id, oldBlob]);
    return (res.rowCount || 0) > 0;
}

/**
 * Every inbox whose tokens are still in the old format, sealed under the vault
 * (the boot migration support-inbox-tokens-vault-2026-12). A value that does not
 * open is left as it is and counted: no key on this server opens it.
 * @returns {Promise<{ resealed: number, unreadable: number }>}
 */
async function resealAllLegacyTokens() {
    const { rows } = await pool.query(
        `SELECT id, organization_id, encrypted_tokens FROM support_inboxes
          WHERE encrypted_tokens IS NOT NULL AND encrypted_tokens <> '' AND encrypted_tokens NOT LIKE '{%'`);
    let resealed = 0;
    let unreadable = 0;
    for (const row of rows) {
        const tokens = decryptTokens(row.encrypted_tokens, row.organization_id);
        if (tokens === null) { unreadable += 1; continue; }
        if (await resealLegacyTokens(row, row.encrypted_tokens, tokens)) resealed += 1;
    }
    return { resealed, unreadable };
}

module.exports = { isLegacyTokenBlob, encryptTokens, decryptTokens, resealLegacyTokens, resealAllLegacyTokens };
