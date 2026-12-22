// @typecheck strict
const { withTransaction } = require('../../db');
const orgVault = require('../orgVault');

/**
 * An OAuth refresh token may be single use. Lock just this account and
 * re-read it before refreshing, including across Bee Flow instances. A
 * parallel disconnect or replacement must never be undone by stale tokens.
 * The callback rechecks expiry and its HTTP operation has a ten second cap.
 * @param {() => Promise<unknown>} initDB
 * @param {{ id: string, ownerUserId: string, orgId: string, provider: string, catalogId: string, endpoint: string }} binding
 * @param {(value: import('../../core/customIntegrations/mcpLibrary/oauth.mts').Account) => Promise<import('../../core/customIntegrations/mcpLibrary/oauth.mts').Account>} renew
 */
async function renewMcpAccount(initDB, binding, renew) {
    await initDB();
    return withTransaction(async client => {
        const { rows } = await client.query(`
            SELECT secret FROM integration_connections
            WHERE id = $1 AND owner_user_id = $2 AND org_id = $3 AND provider = $4
              AND status = 'active' AND kind = 'mcp'
              AND secret_meta->>'mcpAccount' = $5 AND secret_meta->>'boundEndpoint' = $6
            FOR UPDATE
        `, [binding.id, binding.ownerUserId, binding.orgId, binding.provider, binding.catalogId, binding.endpoint]);
        if (!rows[0]?.secret) throw new Error('Account is no longer available.');
        const stored = orgVault.decryptJSON(rows[0].secret, binding.orgId);
        const account = await renew(stored.login);
        if (account !== stored.login) {
            const encrypted = orgVault.encryptJSON({ login: account }, binding.orgId);
            await client.query('UPDATE integration_connections SET secret = $2, updated_at = NOW() WHERE id = $1', [binding.id, encrypted]);
        }
        return account;
    });
}

module.exports = { renewMcpAccount };
