// @typecheck strict
/**
 * The conversion of the PII vault (stores/piiVaultStore.js) to the search key
 * and to sealed values only, run by the boot migration pii-vault-search-key-2026-12.
 */

const { run, getAll } = require('../db');
const log = require('../telemetry/log');
const { encryptField, decryptField, isEnvelope } = require('./lib/fieldEnvelope');
const { initVaultTables } = require('./piiVaultStore');
const { vaultKeysFromDek, SEARCH_KEY_LENGTH, searchKey, vaultAad: _aad } = require('./piiVaultKeys');

/**
 * Seal every value still in the clear and give every row the current search
 * key. Per user: the user's escrowed DEK (strict: an escrow that fails leaves
 * that user's rows for the next run, and the run throws so the ladder retries).
 * Compare-and-set per row. A row whose new search key another row of the same
 * value already holds is the older duplicate and is removed (the counters stay,
 * so its token number is never issued again). A sealed value that does not
 * open is left as it is and counted.
 *
 * @param {{ escrowKey?: (userId: string) => Promise<Buffer|null> }} [deps]
 * @returns {Promise<{ users: number, sealed: number, reindexed: number, merged: number, unreadable: number, failedUsers: number }>}
 */
async function convertLegacyEntries(deps = {}) {
    await initVaultTables();
    const escrowKey = deps.escrowKey
        || ((/** @type {string} */ userId) => require('./agent/messageCrypto')._escrowKey(userId, undefined, null, { strict: true }));
    const stale = `(length(norm_key) <> ${SEARCH_KEY_LENGTH} OR value_enc NOT LIKE '{"_bfenc"%')`;
    const users = await getAll(`SELECT DISTINCT user_id FROM pii_vault_entries WHERE ${stale}`, []);
    const out = { users: users.length, sealed: 0, reindexed: 0, merged: 0, unreadable: 0, failedUsers: 0 };
    for (const { user_id: userId } of users) {
        let dek = null;
        try { dek = await escrowKey(userId); } catch (err) {
            log.warn(`[PiiVault] conversion: no key for ${userId}: ${/** @type {Error} */ (err).message}`);
        }
        if (!dek) { out.failedUsers++; continue; }
        await _convertUserRows(userId, vaultKeysFromDek(dek), stale, out);
    }
    if (out.failedUsers > 0) {
        throw new Error(`[PiiVault] ${out.failedUsers} user(s) could not be converted (no key); this runs again at the next start`);
    }
    return out;
}

/**
 * @param {string} userId
 * @param {{ value: Buffer, index: Buffer }} keys
 * @param {string} stale  the WHERE clause of a row still to convert
 * @param {{ sealed: number, reindexed: number, merged: number, unreadable: number }} out
 */
async function _convertUserRows(userId, keys, stale, out) {
    const rows = await getAll(`SELECT id, category, norm_key, value_enc FROM pii_vault_entries WHERE user_id = $1 AND ${stale}`, [userId]);
    for (const row of rows) {
        const aad = _aad(userId, row.category);
        let value;
        try { value = decryptField(row.value_enc, { key: keys.value, aad }); } catch (_) { out.unreadable++; continue; }
        const wasSealed = isEnvelope(row.value_enc);
        const valueEnc = wasSealed ? row.value_enc : encryptField(String(value), { key: keys.value, aad, encrypt: true });
        const normKey = searchKey(userId, row.category, String(value));
        try {
            const res = await run(
                `UPDATE pii_vault_entries SET value_enc = $1, norm_key = $2
                 WHERE id = $3 AND value_enc = $4 AND norm_key = $5`,
                [valueEnc, normKey, row.id, row.value_enc, row.norm_key]);
            if ((res?.rowCount ?? 0) === 0) continue;
            if (!wasSealed) out.sealed++;
            if (row.norm_key !== normKey) out.reindexed++;
        } catch (err) {
            if (/** @type {{ code?: string }} */ (err).code !== '23505') throw err;
            await run('DELETE FROM pii_vault_entries WHERE id = $1 AND norm_key = $2', [row.id, row.norm_key]);
            out.merged++;
        }
    }
}

module.exports = { convertLegacyEntries };
