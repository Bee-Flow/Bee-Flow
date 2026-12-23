// @typecheck strict
/** The token exchange is server-only. No grant, refresh token or user
 * credentials ever come from the wizard for a service with browser sign-in. */
const { HttpError } = require('../../http/errors');
const def = require('./definition');
const oauth = require('./oauth.mts');
const deps = require('./deps');

/**
 * @typedef {import('./oauth.mts').Account} Account
 * @typedef {import('./definition').LibraryAuth} LibraryAuth
 * @typedef {NonNullable<Awaited<ReturnType<typeof import('../../../stores/integrationConnectionStore').getConnectionWithSecret>>>} Connection
 */

function reconnect() {
    return new HttpError(409, 'sign_in_required', 'Sign in with the provider again under Settings → Connections.');
}

/**
 * The public caller can supply a manually entered key OR reference the
 * grant in their own sealed session. An account is never interchangeable
 * with a pasted key, including on an endpoint on the same host.
 * @param {LibraryAuth} auth
 * @param {unknown} value
 * @param {Account | null | undefined} login
 * @param {string} url
 */
function forSetup(auth, value, login, url) {
    def.checkCredentialValue(value);
    if (!auth.signIn && !login) return def.secretObjectFor(auth, value);
    const entry = auth.signIn && oauth.accountEntry(auth.signIn, url);
    if (!entry || !login || value != null || entry.url !== url || (login.expiresAt !== null && login.expiresAt <= Date.now())) throw reconnect();
    oauth.assertBound(login, entry);
    return { token: login.token };
}

/**
 * @param {LibraryAuth} auth
 * @param {string} url
 * @param {Record<string, unknown>} values
 * @param {Account | null | undefined} login
 */
function forStorage(auth, url, values, login) {
    const endpoint = new URL(url);
    const bound = { boundOrigin: endpoint.origin, boundEndpoint: endpoint.href };
    if (login && auth.signIn) {
        return { secretMeta: { ...bound, mcpAccount: auth.signIn }, secretObject: { login } };
    }
    return { secretMeta: { ...bound, fields: Object.keys(values) }, secretObject: values };
}

/**
 * Never return the refresh token or the account envelope to the MCP client.
 * @param {Connection} conn
 * @param {string} userId
 * @param {string} url
 * @param {string | null | undefined} [requiredAccount]
 */
async function forRun(conn, userId, url, requiredAccount) {
    const id = conn.secretMeta?.mcpAccount;
    if (!id && !requiredAccount) return conn.secret;
    const entry = typeof id === 'string' && oauth.accountEntry(id, url);
    if (!entry || entry.url !== url || (requiredAccount && id !== requiredAccount) || conn.ownerUserId !== userId) throw reconnect();
    const login = /** @type {Account | undefined} */ (conn.secret?.login);
    if (!login || conn.secretMeta?.boundEndpoint !== url) throw reconnect();
    oauth.assertBound(login, entry);
    if (!oauth.needsRefresh(login)) return { token: login.token };
    const account = await deps.connStore().renewMcpAccount({
        id: conn.id, ownerUserId: userId, orgId: conn.orgId, provider: conn.provider, catalogId: entry.id, endpoint: url,
    }, stored => oauth.freshAccount(stored, entry));
    return { token: account.token };
}

/** @param {import('../customMcpClient').McpIntegration} integration */
function getIntegrationOrgId(integration) {
    return integration.orgId !== undefined ? integration.orgId : integration.org_id;
}

/**
 * Resolve + decrypt the credential for this integration, like the REST
 * runner does: provider 'custom:<integrationId>' through
 * resolveConnectionForRun, then getConnectionWithSecret, with org and
 * bound-origin assertions. Returns { secretObject, connectionId }
 * ({ secretObject: null, connectionId: null } when the definition needs no
 * credential).
 * @param {import('../customMcpClient').McpIntegration} integration
 * @param {import('../customMcpClient').McpBlock} mcp
 * @param {string} userId
 */
async function resolveCredential(integration, mcp, userId) {
    if (mcp.authStyle === 'none' || !mcp.valueTemplate) {
        return { secretObject: null, connectionId: null };
    }
    const integrationConnectionStore = deps.connStore();
    const provider = `custom:${integration.id}`;
    const orgId = getIntegrationOrgId(integration);

    const resolution = await integrationConnectionStore.resolveConnectionForRun({
        runningUserId: userId,
        runningUserOrgId: orgId,
        provider,
    });
    if (!resolution.available || !resolution.connectionId) {
        throw new Error(`No connection configured for integration "${integration.name || integration.slug}". Connect it under Integrations first.`);
    }
    const conn = await integrationConnectionStore.getConnectionWithSecret(resolution.connectionId);
    if (!conn) throw new Error('Connection not found.');

    validateConnection(conn, provider, orgId, mcp.url);
    const { hashDefinition } = require('../../../utils/definitionHash.mts');
    const snapshot = integration.activatedDefinition || integration.activated_definition || integration.definition;
    const requiredAccount = oauth.signInEntry(snapshot?.meta?.catalogId || '')?.id;
    const secretObject = await forRun(conn, userId, mcp.url, requiredAccount);
    // Rotation keeps the connection id. The digest also invalidates a
    // session created in another process before an account was refreshed.
    return { secretObject, connectionId: conn.id + ':' + hashDefinition(secretObject) };
}

/**
 * @param {Connection & { org_id?: string | null, secret_meta?: Record<string, unknown> }} conn
 * @param {string} provider
 * @param {string | null | undefined} orgId
 * @param {string} url
 */
function validateConnection(conn, provider, orgId, url) {
    const connOrgId = conn.orgId !== undefined ? conn.orgId : conn.org_id;
    if (connOrgId !== orgId || conn.provider !== provider || conn.status !== 'active') {
        throw new Error('Connection is not available for this integration.');
    }
    const meta = conn.secretMeta || conn.secret_meta || {};
    const endpoint = new URL(url);
    if (meta.boundOrigin !== endpoint.origin || (meta.boundEndpoint && meta.boundEndpoint !== endpoint.href)) {
        throw new Error('Connection is bound to a different endpoint. Reconnect the integration.');
    }
    if (!conn.secret || typeof conn.secret !== 'object') {
        throw new Error('Connection has no stored credential. Reconnect the integration.');
    }
}

module.exports = { forSetup, forStorage, forRun, resolveCredential };
