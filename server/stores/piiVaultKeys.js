// @typecheck strict
/**
 * The keys and the search index of the PII vault (stores/piiVaultStore.js).
 *
 * Lookup is by value, so the value needs an index. A plain SHA-256 of
 * "tomsmit@beeflow.nl" would let anyone holding a database dump CONFIRM a guess
 * — offline, instantly, for every entry — which leaks precisely what the vault
 * exists to protect. It is therefore a keyed blind index (the search key):
 * HMAC-SHA384 under a per-user key derived from MASTER_ENCRYPTION_KEY, useless
 * without the server's secret, and the same on every tier.
 *
 * Earlier versions wrote HMAC-SHA256 under a key from the user's DEK, or a plain
 * SHA-256 when no key resolved (next to a plaintext value). Reads still find
 * those forms while the crypto transition window is open
 * (security/cryptoTransition.mts, counted as `legacy_search_key`); the boot
 * migration pii-vault-search-key-2026-12 rewrites them, and seals every value
 * still in the clear.
 *
 */

const crypto = require('crypto');

/**
 * The two vault keys for an escrowed DEK. Exported so the encryption backfill
 * derives them from the DEK resolveCrypto already handed it (backgroundKey IS
 * the escrow key on both encrypting tiers) instead of copying the HKDF labels.
 * @param {Buffer} dek
 * @returns {{ value: Buffer, index: Buffer }}
 */
function vaultKeysFromDek(dek) {
    return {
        value: Buffer.from(crypto.hkdfSync('sha256', dek, Buffer.from('beeflow:piivault:v1'), 'value', 32)),
        index: Buffer.from(crypto.hkdfSync('sha256', dek, Buffer.from('beeflow:piivault:v1'), 'index', 32)),
    };
}

/**
 * Comparison form of a value: case-, punctuation- and whitespace-insensitive.
 * @param {string} value
 */
function normaliseValue(value) {
    return String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** The hex length of a search key (HMAC-SHA384); the older forms are 64 long. */
const SEARCH_KEY_LENGTH = 96;

/**
 * The per-user key of the search index, from the master-key chain.
 * @param {string} userId
 * @returns {Buffer}
 */
function _searchIndexKey(userId) {
    const master = process.env.MASTER_ENCRYPTION_KEY;
    if (!master) throw new Error('MASTER_ENCRYPTION_KEY is required for the PII vault index');
    return Buffer.from(crypto.hkdfSync('sha384', master, Buffer.from('beeflow:piivault:index:v2'), `user:${userId}`, 48));
}

/**
 * The search key for (category, value) of one user: HMAC-SHA384 under a key
 * from the master-key chain. What norm_key holds for every row written now.
 * @param {string} userId
 * @param {string} category
 * @param {string} value
 */
function searchKey(userId, category, value) {
    return crypto.createHmac('sha384', _searchIndexKey(userId)).update(`${category}|${normaliseValue(value)}`).digest('hex');
}

/**
 * @param {string} userId
 * @param {string} category
 */
function vaultAad(userId, category) {
    return `bfvault:v1:${userId}:${category}`;
}

module.exports = { vaultKeysFromDek, normaliseValue, SEARCH_KEY_LENGTH, searchKey, vaultAad };
