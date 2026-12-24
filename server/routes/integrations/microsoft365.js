// @typecheck strict
/**
 * Microsoft 365 connector routes — mounted at /api/integrations/microsoft.
 *
 * PKCE and session-bound state protect the consent flow. Mailbox scopes
 * belong to this connector and stay out of sign-in. Site permissions
 * require a separate, explicit choice and an enabled SharePoint app.
 * The encrypted vault gives password, foreign SSO and org-less users a
 * lasting Microsoft connection without replacing their login identity.
 *
 * The callback must close the popup even on error. Disconnect removes
 * local credentials. Users revoke provider consent on myaccount.microsoft.com.
 */

const { fetchFixedEndpoint } = require('../../utils/fixedEndpointFetch.mts');
const express = require('express');
const { validate } = require('../../core/http/validate');
const { bodyOf } = require('../../core/http/schemaParts');
const crypto = require('crypto');
const log = require('../../telemetry/log');
const router = express.Router();
const configStore = require('../../stores/configStore');
const automationCredentialStore = require('../../stores/automationCredentialStore');
const { OAUTH_PROVIDERS, MICROSOFT_SCOPES, loadConfig, requireAuth } = require('../../auth/permissions');
const { fallback, bestEffort } = require('../../utils/bestEffort');

/**
 * The login scopes plus delegated shared-mailbox access.
 *
 * Sending itself needs no write access: the shared send layer defaults to
 * Graph's single-call `reply`, which only needs Mail.Send(.Shared). Mail.ReadWrite
 * and Mail.ReadWrite.Shared are requested here, on the connect flow only (not on
 * login), because saving a reply as a DRAFT (App Studio send_email mode "draft")
 * writes to the mailbox. The administrator must add them to the app
 * registration; an existing connection has to be reconnected to carry them.
 */
const MS_CONNECT_SCOPES = Object.freeze([
    ...MICROSOFT_SCOPES,
    'Mail.Read.Shared',
    'Mail.Send.Shared',
    'Mail.ReadWrite',
    'Mail.ReadWrite.Shared',
]);

// Which scopes a shared mailbox needs, and whether a grant has them, is one
// rule shared with the Outlook tools and the trigger.
const { hasSharedMailboxScopes } = require('../../core/integrations/outlookMailbox.mts');
const { requestedSitesScope, sharePointAccess } = require('../../core/integrations/sharePointScope.mts');

/** @param {unknown} choice */
function connectionScopes(choice) {
    const scope = requestedSitesScope(choice);
    return (scope ? [...MS_CONNECT_SCOPES, scope] : MS_CONNECT_SCOPES).join(' ');
}

/** @param {string} userId @param {import('express').Request} req */
async function mayConnectSharePoint(userId, req) {
    const { isIntegrationPermittedForUser } = require('../../core/integrations/integrationTools');
    return isIntegrationPermittedForUser({ userId, appId: 'sharepoint', session: req.session });
}

async function getMicrosoftClientConfig() {
    const config = await loadConfig();
    const providerConfig = config.providers?.microsoft || {};
    return {
        clientId: providerConfig.clientId || '',
        clientSecret: providerConfig.clientSecret || '',
        tenantId: providerConfig.tenantId || 'common',
    };
}

/** @param {import('express').Request} req */
function buildRedirectUri(req) {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return `${protocol}://${host}/api/integrations/microsoft/callback`;
}

// Org members use their org key; org-less accounts get a per-user scope so the
// connection outlives the session (upsertCredential needs a non-empty orgId for
// key derivation). Same rule as the Google connector.
/** @param {{ organizationId?: string | null, id?: string } | null | undefined} user */
function resolveVaultOrgId(user) {
    return user?.organizationId || `user:${user?.id}`;
}

/** @param {unknown} received @param {unknown} expected */
function statesMatch(received, expected) {
    if (typeof received !== 'string' || typeof expected !== 'string') return false;
    if (!received || !expected || received.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}

// ─── Generate OAuth URL ──────────────────────────────────────────
router.get('/auth-url', requireAuth, async (req, res) => {
    const userId = req.session?.user?.id;
    if (!userId) return res.status(401).json({ error: 'Not authenticated' });
    const sites = req.query.sharepoint;
    if (sites !== undefined && !requestedSitesScope(sites)) return res.status(400).json({ error: 'Choose read or write access for SharePoint.' });
    if (sites && !await mayConnectSharePoint(userId, req)) return res.status(403).json({ error: 'SharePoint is not enabled for your account.' });

    const { clientId, tenantId } = await getMicrosoftClientConfig();
    if (!clientId) {
        return res.status(400).json({
            error: 'Microsoft 365 is not configured. Ask your admin to set the Microsoft Client ID and Secret.',
            code: 'microsoft_not_configured',
        });
    }

    const redirectUri = buildRedirectUri(req);
    const state = crypto.randomBytes(16).toString('hex');
    const codeVerifier = crypto.randomBytes(32).toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    req.session.microsoftConnectState = state;
    req.session.microsoftConnectVerifier = codeVerifier;
    req.session.microsoftConnectRedirectUri = redirectUri;
    req.session.microsoftConnectSharePoint = sites;
    req.session.save?.();

    const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        response_mode: 'query',
        scope: connectionScopes(sites),
        state,
        // Force the consent screen so the wider shared-mailbox scopes are
        // actually presented to a user who already consented to the
        // narrower login set.
        prompt: 'consent',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
    });

    res.json({ url: `${OAUTH_PROVIDERS.microsoft.authUrl(tenantId)}?${params}` });
});

// Teams admin consent answer (same redirect URI): consent.mts records it only for the session that asked.
/** @param {import('express').Request} req @param {import('express').Response} res */
async function handleTeamsAdminConsent(req, res) {
    const { recorded, granted } = await require('../../core/meetingNotes/teamsSetup/consent.mts').answerAdminConsent(req);
    res.send(callbackHTML(!recorded ? 'Thank you. Return to Bee Flow and run the Teams test again.' : granted ? 'Admin consent recorded. You can close this window.' : 'Admin consent was not completed. You can close this window.', recorded && granted, 'teams-admin-consent'));
}

// ─── OAuth Callback ──────────────────────────────────────────────
router.get('/callback', /** @param {import('express').Request<{}, any, any, { code?: string, state?: string, error?: string, error_description?: string }>} req */ async (req, res) => {
    if (Object.prototype.hasOwnProperty.call(req.query, 'admin_consent')) return handleTeamsAdminConsent(/** @type {import('express').Request} */ (/** @type {unknown} */ (req)), res);
    const { code, state, error, error_description: errorDescription } = req.query;
    const userId = req.session?.user?.id;

    const expectedState = req.session.microsoftConnectState;
    const codeVerifier = req.session.microsoftConnectVerifier || '';
    const storedRedirectUri = req.session.microsoftConnectRedirectUri;
    const sites = req.session.microsoftConnectSharePoint;
    const clearOAuthState = () => {
        delete req.session.microsoftConnectState;
        delete req.session.microsoftConnectVerifier;
        delete req.session.microsoftConnectRedirectUri;
        delete req.session.microsoftConnectSharePoint;
        req.session.save?.();
    };

    if (error) {
        log.error('[MicrosoftConnector] OAuth error:', error, errorDescription || '');
        clearOAuthState();
        // AADSTS65001 = the tenant requires an administrator to consent. Saying
        // "try again" there sends the user in a loop they cannot break.
        const needsAdmin = /AADSTS65001|consent_required|admin_consent/i.test(String(errorDescription || error));
        return res.send(callbackHTML(
            needsAdmin
                ? 'Your Microsoft administrator must approve this app before you can connect.'
                : 'Microsoft authorization was denied.',
            false,
        ));
    }
    if (!userId) return res.send(callbackHTML('Not authenticated. Please log in first.', false));
    if (!statesMatch(state, expectedState)) {
        clearOAuthState();
        return res.send(callbackHTML('Invalid state parameter. Please try again.', false));
    }
    clearOAuthState();

    try {
        if (sites && !await mayConnectSharePoint(userId, req)) return res.send(callbackHTML('SharePoint is not enabled for your account.', false));
        const { clientId, clientSecret, tenantId } = await getMicrosoftClientConfig();
        const redirectUri = storedRedirectUri || buildRedirectUri(req);

        const tokenRes = await fetchFixedEndpoint(OAUTH_PROVIDERS.microsoft.tokenUrl(tenantId), {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code: String(code), // what URLSearchParams would make of it
                redirect_uri: redirectUri,
                client_id: clientId,
                client_secret: clientSecret,
                code_verifier: codeVerifier,
                scope: connectionScopes(sites),
            }),
        });
        if (!tokenRes.ok) {
            const errText = await tokenRes.text();
            if (/AADSTS65001/i.test(errText)) {
                log.error('[MicrosoftConnector] admin consent required');
                return res.send(callbackHTML('Your Microsoft administrator must approve this app before you can connect.', false));
            }
            throw new Error(`Token exchange failed: ${tokenRes.status} ${errText.slice(0, 300)}`);
        }
        const tokenData = /** @type {{ access_token?: string, refresh_token?: string, expires_in?: number | string, scope?: string }} */ (await tokenRes.json());
        if (!tokenData.refresh_token) {
            // Without offline_access there is no unattended refresh, so the
            // connection would silently die within the hour.
            throw new Error('Microsoft did not return a refresh token (offline_access scope required).');
        }

        let email = '';
        try {
            const infoRes = await fetchFixedEndpoint(`${OAUTH_PROVIDERS.microsoft.userInfoUrl}?$select=mail,userPrincipalName`, {
                headers: { Authorization: `Bearer ${tokenData.access_token}` },
            });
            if (infoRes.ok) {
                const info = /** @type {{ mail?: string, userPrincipalName?: string }} */ (await infoRes.json());
                email = String(info.mail || info.userPrincipalName || '').toLowerCase();
            }
        } catch (err) { fallback('routes/integrations/microsoft365:userinfo', err); /* status just shows no email */ }

        const userStore = require('../../stores/userStore');
        const user = await userStore.getUser(userId).catch((e) => fallback('routes/integrations/microsoft365:anon', e, null));
        const orgId = resolveVaultOrgId({ ...user, id: userId });
        await automationCredentialStore.upsertCredential({
            userId,
            orgId,
            provider: 'microsoft',
            microsoftSource: 'connector',
            accessToken: tokenData.access_token || null,
            refreshToken: tokenData.refresh_token || null,
            expiresAt: tokenData.expires_in ? Date.now() + Number(tokenData.expires_in) * 1000 : null,
            // The granted scope drives microsoftRefreshScope, so a refresh keeps
            // the shared-mailbox grant instead of narrowing back to login scopes.
            scope: tokenData.scope || MS_CONNECT_SCOPES.join(' '),
        });
        await configStore.setConfig(`microsoft365_email_user_${userId}`, email);

        try {
            const coworkStore = require('../../stores/coworkStore');
            const resumed = await coworkStore.resumeNeedsReauthForUser(userId);
            if (resumed > 0) log.info(`[MicrosoftConnector] resumed ${resumed} automation(s) for user ${userId}`);
        } catch (e) {
            log.warn(`[MicrosoftConnector] resume-automations failed: ${/** @type {Error} */ (e).message}`);
        }

        try {
            const integrationConnectionStore = require('../../stores/integrationConnectionStore');
            await integrationConnectionStore.upsertOAuthConnection({
                ownerUserId: userId,
                orgId: user?.organizationId || null,
                provider: 'microsoft',
                label: email || 'Default',
                secretMeta: { source: 'connector', email: email || null, scope: tokenData.scope || null },
            });
        } catch (e) {
            log.warn(`[MicrosoftConnector] connection metadata row skipped: ${/** @type {Error} */ (e).message}`);
        }

        // Hydrate the live session so tools light up without a re-login — but
        // never clobber an existing OAuth identity (Google/Nextcloud SSO).
        const microsoftLogin = req.session.oauthProvider === 'microsoft' && req.session.microsoftIdentityVersion === 2;
        if (!req.session.oauthProvider || microsoftLogin) {
            req.session.accessToken = tokenData.access_token;
            req.session.refreshToken = tokenData.refresh_token || null;
            req.session.oauthProvider = 'microsoft';
            req.session.microsoftConnector = true;
            if (microsoftLogin) delete req.session.oauthConnectionId;
            else req.session.oauthTokenSource = 'connector';
            req.session.oauthScope = tokenData.scope || MS_CONNECT_SCOPES.join(' ');
        }

        log.info(`[MicrosoftConnector] Connected for user ${userId}`);
        res.send(callbackHTML(email ? `Connected as ${email}!` : 'Microsoft 365 connected!', true));
    } catch (err) {
        log.error('[MicrosoftConnector] Token exchange error:', /** @type {Error} */ (err).message);
        res.send(callbackHTML('Microsoft connection failed. Please try again.', false));
    }
});

// ─── Connection Status ───────────────────────────────────────────
router.get('/status', requireAuth, async (req, res) => {
    const userId = req.session?.user?.id;
    if (!userId) return res.status(401).json({ error: 'Not authenticated' });

    const { clientId, clientSecret } = await getMicrosoftClientConfig();
    const configured = !!(clientId && clientSecret);

    const cred = await automationCredentialStore.getCredential(userId, 'microsoft').catch((e) => fallback('routes/integrations/microsoft365:anon#2', e, null));
    // Microsoft-SSO users without an org have no vault row but ARE connected
    // for this session.
    const sessionConnected = req.session?.oauthProvider === 'microsoft' && !req.session.microsoftConnector && !!req.session.accessToken;
    const connected = cred?.status === 'active' || sessionConnected;
    const needsReauth = !connected && cred?.status === 'needs_reauth';

    // Saving a draft needs a write grant for the chosen mailbox, separate from the shared trigger's scopes.
    const scope = cred?.scope || req.session?.oauthScope || null;
    const sharedMailboxGranted = hasSharedMailboxScopes(scope);
    const { draftScopeGranted } = require('../../services/email/draft.mts');

    let email = await configStore.getConfig(`microsoft365_email_user_${userId}`).catch((e) => fallback('routes/integrations/microsoft365:anon#3', e, null));
    if (!email && sessionConnected) email = req.session.user?.email || null;

    res.json({
        configured, connected, needsReauth, sharedMailboxGranted,
        sharePoint: connected ? sharePointAccess(scope) : null,
        draftGranted: draftScopeGranted('outlook', scope, { mode: 'own' }) === true,
        sharedDraftGranted: sharedMailboxGranted && draftScopeGranted('outlook', scope, { mode: 'shared' }) === true,
        email: connected || needsReauth ? email : null,
        // Connected only through the Microsoft login, no vault row: the
        // tile then hides Disconnect, which would clear the SSO tokens from
        // this session and break every Microsoft app until the next login.
        viaSso: sessionConnected && cred?.status !== 'active',
    });
});

// ─── Disconnect ──────────────────────────────────────────────────
router.post('/disconnect', requireAuth, validate({ body: bodyOf({}, 'Disconnecting Microsoft 365') }), async (req, res) => {
    const userId = req.session?.user?.id;
    if (!userId) return res.status(401).json({ error: 'Not authenticated' });

    const { revokeProviderCredential } = require('../../auth/oauthRoutes');
    const result = await revokeProviderCredential(userId, 'microsoft');

    await configStore.deleteConfig(`microsoft365_email_user_${userId}`).catch((e) => bestEffort('routes/integrations/microsoft365:anon#4', e));

    if (req.session.oauthProvider === 'microsoft') {
        delete req.session.microsoftConnector;
        delete req.session.accessToken;
        delete req.session.refreshToken;
        delete req.session.oauthProvider;
        delete req.session.oauthTokenSource;
        delete req.session.oauthScope;
        req.session.save?.();
    }

    log.info(`[MicrosoftConnector] Disconnected for user ${userId}`);
    res.json({
        success: true,
        hadCredential: result.found,
        // Microsoft exposes no revocation endpoint, so be honest about it
        // rather than implying the grant is gone at the provider.
        providerRevokeSupported: false,
        revokeHint: 'Remove Bee Flow at https://myaccount.microsoft.com/ to revoke access at Microsoft.',
    });
});

// ─── Callback HTML (self-closing popup) ──────────────────────────
function openerTargetOrigin() {
    const host = process.env.CLIENT_PUBLIC_HOST;
    if (!host) return '*';
    return /^https?:\/\//i.test(host) ? host.replace(/\/+$/, '') : `https://${host}`;
}

// The message can carry the account's address as Graph returned it; it is
// text, never markup.
/** @param {unknown} value */
function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** @param {string} message @param {boolean} success @param {string} [type] the postMessage type the opener listens for */
function callbackHTML(message, success, type = 'microsoft-callback') {
    return `<!DOCTYPE html>
<html><head><title>Microsoft 365</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0a0a0a; color: #fff; }
  .card { text-align: center; padding: 40px; border-radius: 16px; background: #1a1a1a; box-shadow: 0 8px 32px rgba(0,0,0,.3); max-width: 400px; }
  .icon { font-size: 48px; margin-bottom: 16px; }
  h2 { font-size: 18px; font-weight: 600; margin: 0 0 8px; }
  p { color: #888; font-size: 14px; margin: 0; }
</style>
</head><body>
<div class="card">
  <div class="icon">${success ? '✅' : '❌'}</div>
  <h2>${escapeHtml(message)}</h2>
  <p>${success ? 'You can close this window.' : 'Please close this window and try again.'}</p>
</div>
<script>
  if (window.opener) {
    try { window.opener.postMessage({ type: ${JSON.stringify(type)}, success: ${success} }, ${JSON.stringify(openerTargetOrigin())}); } catch (e) { console.debug("opener gone", e); }
    setTimeout(() => window.close(), 1500);
  }
</script>
</body></html>`;
}

/** @typedef {import('express').Router & Record<string, unknown>} RouterExports */
module.exports = router;
/** @type {RouterExports} */ (module.exports).MS_CONNECT_SCOPES = MS_CONNECT_SCOPES;
/** @type {RouterExports} */ (module.exports).hasSharedMailboxScopes = hasSharedMailboxScopes;
/** @type {RouterExports} */ (module.exports).buildRedirectUri = buildRedirectUri; // also the Teams admin consent redirect
