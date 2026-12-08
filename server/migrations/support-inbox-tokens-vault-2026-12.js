#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: the OAuth tokens of the support inboxes move to the org vault (2026-12).
 *
 * The tokens of a connected support mailbox were sealed under a key derived from SESSION_SECRET. From
 * this version they are sealed with the org vault (stores/orgVault.js), on the MASTER_ENCRYPTION_KEY
 * chain like every other stored credential, so a master-key rotation covers them. This seals every
 * value still in the old format again under the vault; the store also does that for a row it reads.
 *
 * Compare-and-set per row, so a token refresh that lands in between wins and a rerun or a second
 * replica changes nothing. A value that does not open is left as it is and counted: it was
 * unreadable before this ran, and the mailbox has to be connected again either way.
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/support-inbox-tokens-vault-2026-12.js
 */

/**
 * @param {{ store?: Pick<typeof import('../stores/supportInboxStore'), 'resealAllLegacyTokens'> }} [deps]
 * @returns {Promise<{ resealed: number, unreadable: number }>}
 */
async function up({ store = require('../stores/supportInboxStore') } = {}) {
    return store.resealAllLegacyTokens();
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[support-inbox-tokens-vault-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
