// @typecheck strict
'use strict';
/**
 * Migration: which identity provider made an account (2026-12).
 *
 * The Microsoft, Google and Nextcloud sign-ins and the Microsoft directory
 * sync created accounts without `users.provider`, so the work-account
 * password rules (auth/secondFactorDuty.mts isSsoAccount) never applied to
 * them. They write `provider` and `auto_provisioned` now; this fills both in
 * for the accounts they made before, and only where the account id itself
 * says which path made it:
 *
 *   - `azure-<tenant>-<object id>`, the row's own tenant and object id: the
 *     Microsoft directory sync (integrations/azureGroupSyncSteps.js);
 *   - `azure-<first 8 of the object id>`, alone or with a `-<suffix>`: the
 *     Microsoft sign-in of an identity without an e-mail address
 *     (auth/ssoUserResolver.js deriveLocalUserId);
 *   - the object id itself: the Microsoft sign-in of old (ssoUserResolver.js
 *     isAzureOid);
 *   - a 21-digit id: the Google sign-in under the Google `sub`;
 *   - `nextcloud-<uid>`: the Nextcloud sign-in.
 *
 * The last two are the shapes sso-identities-2026-11 accepted, and every row
 * also needs what that migration asked: no credential or second factor of its
 * own (no password, or the empty hash the directory sync writes; no OPAQUE
 * record, where an encryption PIN lives too; no second factor), and not the
 * platform administrator. An account somebody set a password on, an account
 * under an e-mail-derived id, and an account with a provider already are
 * left exactly as they are.
 *
 * Idempotent: a rerun finds nothing left to change.
 */

const NO_CREDENTIAL = `COALESCE("passwordHash", '') = '' AND "opaqueRecord" IS NULL
    AND COALESCE(mfa_enabled, FALSE) = FALSE AND COALESCE(role, '') <> 'admin'`;
const NO_PROVIDER = `(provider IS NULL OR provider = '')`;

const MICROSOFT_ID = `"azureUserId" IS NOT NULL AND LENGTH("azureUserId") = 36 AND (
        LOWER(id) = LOWER('azure-' || "azureTenantId" || '-' || "azureUserId")
     OR LOWER(id) = LOWER("azureUserId")
     OR LOWER(id) = LOWER('azure-' || LEFT("azureUserId", 8))
     OR STARTS_WITH(LOWER(id), LOWER('azure-' || LEFT("azureUserId", 8) || '-')))`;

/** provider → the id shape that proves the provider's sign-in or sync made the row. */
const MADE_BY = Object.freeze({
    microsoft: MICROSOFT_ID,
    google: `"azureUserId" IS NULL AND id ~ '^[0-9]{21}$'`,
    nextcloud: `"azureUserId" IS NULL AND id LIKE 'nextcloud-%' AND LENGTH(id) > 10`,
});

/**
 * @param {{ run: (sql: string, params?: unknown[]) => Promise<{ rowCount?: number | null } | unknown> }} [db]
 * @returns {Promise<Record<string, number>>} rows marked per provider
 */
async function up(db = require('../db')) {
    /** @type {Record<string, number>} */
    const marked = {};
    for (const [provider, madeBy] of Object.entries(MADE_BY)) {
        const result = /** @type {{ rowCount?: number | null }} */ (await db.run(`
            UPDATE users SET provider = $1, auto_provisioned = TRUE
             WHERE ${NO_PROVIDER} AND ${NO_CREDENTIAL} AND ${madeBy}`, [provider]));
        marked[provider] = result?.rowCount || 0;
    }
    console.log(`[Migration] sso-account-provider-2026-12: ${marked.microsoft} Microsoft, ${marked.google} Google and ${marked.nextcloud} Nextcloud accounts marked`);
    return marked;
}

module.exports = { up };

if (require.main === module) {
    up().then(() => process.exit(0)).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
