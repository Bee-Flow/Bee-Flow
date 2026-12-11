// @typecheck strict
/**
 * The search-index forms of the PII vault from before the search key
 * (stores/piiVaultKeys.js): read while the crypto transition window is open
 * (security/cryptoTransition.mts, counted as `legacy_search_key`), and moved to
 * the current key on a sighting and by the boot migration pii-vault-search-key-2026-12.
 */

const crypto = require('crypto');
const { run } = require('../db');
const { normaliseValue, searchKey } = require('./piiVaultKeys');

/**
 * The index forms earlier versions wrote for (category, value): HMAC-SHA256
 * under the DEK-derived index key, and a plain SHA-256 where no key resolved.
 * Read only while the transition window is open.
 * @param {string} category
 * @param {string} value
 * @param {{ value: Buffer; index: Buffer; } | null} keys
 * @returns {string[]}
 */
function legacySearchKeys(category, value, keys) {
    const norm = `${category}|${normaliseValue(value)}`;
    const out = [crypto.createHash('sha256').update(norm).digest('hex')];
    if (keys) out.push(crypto.createHmac('sha256', keys.index).update(norm).digest('hex'));
    return out;
}

/** Are the older index forms still read? */
const legacyIndexOpen = () => require('../security/cryptoTransition.mts').isFallbackOpen();
/** @param {string} detail */
const noteLegacyIndex = (detail) => require('../security/cryptoTransition.mts').noteLegacyUse('legacy_search_key', detail);

/**
 * The index keys to look up for a batch of candidates: the search key, and
 * while the transition window is open the older index forms as well.
 * @param {string} userId
 * @param {Array<{category: string, value: string}>} candidates
 * @param {{ value: Buffer, index: Buffer } | null} keys
 * @returns {Map<string, { category: string, norm: string, legacy: boolean }>}
 */
function candidateIndex(userId, candidates, keys) {
    const legacyOpen = legacyIndexOpen();
    /** @type {Map<string, { category: string, norm: string, legacy: boolean }>} */
    const byIndex = new Map();
    for (const c of candidates) {
        const norm = c?.value ? normaliseValue(c.value) : '';
        if (!norm) continue;
        byIndex.set(searchKey(userId, c.category, c.value), { category: c.category, norm, legacy: false });
        if (!legacyOpen) continue;
        for (const old of legacySearchKeys(c.category, c.value, keys)) {
            byIndex.set(old, { category: c.category, norm, legacy: true });
        }
    }
    return byIndex;
}

/**
 * A sighting of a value whose entry still carries an older index form (written
 * before the search key, not yet converted by the boot migration): that entry
 * gets the current search key, its value sealed if it was in the clear, and
 * the sighting is counted on it. Not when an entry under the current key
 * already exists; that one is then bumped the usual way.
 *
 * @param {{ userId: string, category: string, value: string, keys: { value: Buffer, index: Buffer },
 *           normKey: string, valueEnc: string }} sighting  normKey: the current search key; valueEnc: the value, sealed
 * @returns {Promise<boolean>} whether an older entry took the sighting
 */
async function upgradeLegacySighting({ userId, category, value, keys, normKey, valueEnc }) {
    const res = await run(
        `UPDATE pii_vault_entries
            SET norm_key = $4, last_used_at = NOW(), use_count = use_count + 1,
                value_enc = CASE WHEN value_enc LIKE '{"_bfenc"%' THEN value_enc ELSE $5 END
          WHERE id = (SELECT id FROM pii_vault_entries
                       WHERE user_id = $1 AND category = $2 AND norm_key = ANY($3::text[])
                       ORDER BY last_used_at DESC LIMIT 1)
            AND NOT EXISTS (SELECT 1 FROM pii_vault_entries WHERE user_id = $1 AND category = $2 AND norm_key = $4)`,
        [userId, category, legacySearchKeys(category, value, keys), normKey, valueEnc]);
    if ((res?.rowCount ?? 0) === 0) return false;
    noteLegacyIndex('pii_vault');
    return true;
}

module.exports = { legacySearchKeys, candidateIndex, legacyIndexOpen, noteLegacyIndex, upgradeLegacySighting };
