// @typecheck strict
/**
 * Unattended-run session resolution (extracted verbatim from engine.js):
 * vault-backed OAuth session building for scheduled/offline runs, connector
 * identity stamping, and the shared enabled-integrations merge re-export.
 */

const log = require('../../telemetry/log');

// ── Session resolution ──────────────────────────────────
//
// The automation runs unattended — the user may not have an active browser
// session at run-time. We must therefore source OAuth tokens from the
// long-lived per-user credential vault (automationAuth), not from the
// `user_sessions` table. Falling back to `user_sessions` masks broken
// integrations: as soon as the user logs out, every Gmail/Calendar/Drive
// step would fail, but a search-only step would still run, producing the
// "no data" emails the user reported.
//
// Resolution order:
//   1. automationAuth.buildUserAuth — vault-backed; works without active login.
//      We ask for ALL OAuth providers the user has connected so the catalog
//      registers every integration the user has rights to use, exactly
//      matching the build-time catalog.
//   2. the connector identity, for a Nextcloud-connector user.
//   3. nothing (null): the run's OAuth steps report "not connected". A
//      signed-in browser session is never taken over: its row holds that
//      tab's tokens and key material, not credentials for unattended work.

// Connector-bound users authenticate to Nextcloud through the ExApp reverse
// proxy, not OAuth — so their automation session must carry the instance binding
// (connectorOrgId + connectorNcUid) and the provider marker that resolveAuth /
// resolveConnectorAuth (nextcloudClient.js) and isConnectorUser gate on.
// Without it, NC tools throw on scheduled/offline runs (no warm web session).
// getUser() returns raw columns, so the uid is `nc_uid` (snake_case).
/**
 * @typedef {{ connectorOrgId?: string | null, connectorNcUid?: string | null, user?: { id?: string, email?: string | null, provider?: string, ncUid?: string | null, [k: string]: unknown }, [k: string]: unknown }} ConnectorSessionLike
 */
/**
 * @template {object} S
 * @param {S | null | undefined} session
 * @param {{ provider?: string, organizationId?: string | null, nc_uid?: string | null } | null | undefined} userRow
 * @returns {S | null | undefined}
 */
function withConnectorIdentity(session, userRow) {
    if (!session || !userRow || userRow.provider !== 'nextcloud_connector') return session;
    const s = /** @type {ConnectorSessionLike} */ (session);
    s.connectorOrgId = s.connectorOrgId || userRow.organizationId || null;
    s.connectorNcUid = s.connectorNcUid || userRow.nc_uid || null;
    s.user = s.user || {};
    if (!s.user.provider) s.user.provider = 'nextcloud_connector';
    if (!s.user.ncUid) s.user.ncUid = userRow.nc_uid || null;
    return session;
}

/**
 * @typedef {{ user: { id: string, email: string | null, organizationId: string | null, role: string | null, provider?: string, ncUid?: string | null },
 *   isAdmin: boolean, accessToken?: string, refreshToken?: string | null, expiresAt?: unknown, oauthProvider?: string | null,
 *   automationProviders: Record<string, unknown>, connectorOrgId?: string | null, connectorNcUid?: string | null }} UnattendedSession
 */
/**
 * @param {string} userId
 * @returns {Promise<UnattendedSession | null | undefined>}
 */
async function resolveUserSession(userId) {
    let userRow = null;
    try {
        const userStore = require('../../stores/userStore');
        userRow = await userStore.getUser(userId).catch((e) => fallback('core/automationRunner/sessionResolution:resolveUserSession', e, null));
        const user = userRow;

        // Which providers (google / microsoft / nextcloud) to fetch tokens for.
        // Shared with the webpage bridge and App Studio connectors — see
        // core/enabledIntegrations.js for why reading only the legacy org column
        // silently produced token-less sessions.
        const { resolveEnabledIntegrations } = require('../integrations/enabledIntegrations');
        const allEnabled = await resolveEnabledIntegrations(userId, user?.organizationId || null);

        const automationAuth = require('../../auth/automationAuth');
        const built = await automationAuth.buildUserAuth(userId, { enabledIntegrations: allEnabled });
        if (built) {
            return withConnectorIdentity({
                // Direct-chat-shaped session so getIntegrationTools and tool
                // dispatchers see the same shape they expect from req.session.
                user: {
                    id: userId,
                    email: user?.email || null,
                    organizationId: user?.organizationId || null,
                    role: user?.role || null,
                },
                isAdmin: !!user?.isAdmin,
                accessToken: built.accessToken,
                refreshToken: built.refreshToken,
                expiresAt: built.expiresAt,
                oauthProvider: built.oauthProvider,
                automationProviders: built.automationProviders || {},
            }, userRow);
        }
    } catch (err) {
        log.warn(`[AutomationRunner] vault session lookup failed for user ${userId}: ${/** @type {Error} */ (err).message}`);
    }

    // Connector-bound users have no OAuth vault entry (buildUserAuth → null),
    // but still need a session carrying their connector identity so NC tools
    // authenticate via the ExApp proxy on scheduled/offline runs; without it
    // they would have no session at all on a headless run.
    if (userRow && userRow.provider === 'nextcloud_connector') {
        return withConnectorIdentity({
            user: {
                id: userId,
                email: userRow.email || null,
                organizationId: userRow.organizationId || null,
                role: userRow.role || null,
            },
            isAdmin: !!userRow.isAdmin,
            automationProviders: {},
        }, userRow);
    }

    return null;
}

// Re-exported for the existing callers/tests; the implementation now lives in
// core/enabledIntegrations.js so the runner, the webpage bridge and App Studio
// connectors cannot drift apart again.
const { mergeEnabled } = require('../integrations/enabledIntegrations');
const { fallback } = require('../../utils/bestEffort');

module.exports = { withConnectorIdentity, resolveUserSession, mergeEnabled };
