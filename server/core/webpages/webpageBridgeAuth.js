// @typecheck strict
/**
 * Webpage Bridge Auth — author-context resolver shared by all three webpage
 * runtime bridges (AI / Automations / Integrations).
 *
 * The bridges run "acts-as-author": when a visitor triggers an action from
 * a published page, the call executes with the WEBPAGE OWNER's credentials,
 * quota, and automations. This module produces the author session object that
 * downstream tool dispatchers (toolDispatcher.executeTool, automationRunner.
 * executeAutomation, llmClient.chat) expect — same shape as `req.session`.
 *
 * Mirrors `resolveUserSession` in automationRunner.js: vault-backed via
 * automationAuth.buildUserAuth, otherwise a bare shim. The author's signed-in
 * browser session is never taken over. We duplicate rather than depend on the
 * runner so the bridge keeps working even if the runner module changes shape.
 */

const userStore = require('../../stores/userStore');
const automationAuth = require('../../auth/automationAuth');
const webpageStore = require('../../stores/webpageStore');

// Which provider tokens to load. This must not read only the LEGACY
// `organizations."enabledIntegrations"` column, or an org using the current
// `org_enabled_integrations` column resolves to an empty list and every
// Google/Microsoft action on a published page silently loses its token. Shared
// now with the runner and App Studio connectors — see core/enabledIntegrations.js.
const { resolveEnabledIntegrations } = require('../integrations/enabledIntegrations');
const log = require('../../telemetry/log');
const { fallback } = require('../../utils/bestEffort');

/**
 * @param {string} authorUserId
 * @param {Awaited<ReturnType<typeof userStore.getUser>> | null} authorUser
 */
async function buildAuthorSession(authorUserId, authorUser) {
    const allEnabled = await resolveEnabledIntegrations(authorUserId, authorUser?.organizationId || null);
    try {
        const built = await automationAuth.buildUserAuth(authorUserId, { enabledIntegrations: allEnabled });
        if (built) {
            return {
                user: {
                    id: authorUserId,
                    email: authorUser?.email || null,
                    organizationId: authorUser?.organizationId || null,
                    role: authorUser?.role || null,
                },
                isAdmin: !!authorUser?.isAdmin,
                accessToken: built.accessToken,
                refreshToken: built.refreshToken,
                expiresAt: built.expiresAt,
                oauthProvider: built.oauthProvider,
                automationProviders: built.automationProviders || {},
            };
        }
    } catch (err) {
        log.warn(`[WebpageBridgeAuth] buildUserAuth failed for user ${authorUserId}: ${/** @type {Error} */ (err).message}`);
    }

    // No OAuth credentials available — return the bare shim. AI calls still
    // work (they don't need OAuth); integrations that require OAuth will
    // surface a clear "not connected" error from the dispatcher.
    return {
        user: {
            id: authorUserId,
            email: authorUser?.email || null,
            organizationId: authorUser?.organizationId || null,
            role: authorUser?.role || null,
        },
        isAdmin: !!authorUser?.isAdmin,
        automationProviders: {},
    };
}

/**
 * Load everything a bridge route needs to act on behalf of the webpage's
 * author. Returns `null` if the webpage doesn't exist.
 * @param {string} webpageId
 */
async function loadAuthorContext(webpageId) {
    if (!webpageId) return null;
    const webpage = await webpageStore.getWebpageRaw(webpageId);
    if (!webpage) return null;
    const authorUserId = webpage.userId;
    const authorUser = await userStore.getUser(authorUserId).catch((e) => fallback('core/webpages/webpageBridgeAuth:loadAuthorContext', e, null));
    const authorSession = await buildAuthorSession(authorUserId, authorUser);
    const bridgeGrants = await webpageStore.getBridgeGrants(webpageId);
    return {
        webpage,
        authorUserId,
        authorOrgId: authorUser?.organizationId || null,
        authorUser,
        authorSession,
        bridgeGrants,
    };
}

module.exports = {
    loadAuthorContext,
};
