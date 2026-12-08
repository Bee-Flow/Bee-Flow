#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: every PII vault entry sealed and under the keyed search key (2026-12).
 *
 * The vault (stores/piiVaultStore.js) looks a value up by its search key, now HMAC-SHA384 under a
 * per-user key from MASTER_ENCRYPTION_KEY. Entries written before carry HMAC-SHA256 under a key from
 * the user's DEK, or a plain SHA-256 next to a value stored in the clear where no key resolved. This
 * seals every value still in the clear under the user's escrowed key and gives every row the current
 * search key, so the reads stop needing the older forms before the transition window ends.
 *
 * Compare-and-set per row; an older duplicate of a value is removed (its counter stays). A user whose
 * key cannot be had keeps their rows and makes this entry fail, so the ladder runs it again at the next
 * start; a rerun converts only what is left.
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/pii-vault-search-key-2026-12.js
 */

/**
 * @param {{ store?: Pick<typeof import('../stores/piiVaultConversion'), 'convertLegacyEntries'> }} [deps]
 */
async function up({ store = require('../stores/piiVaultConversion') } = {}) {
    return store.convertLegacyEntries();
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[pii-vault-search-key-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
