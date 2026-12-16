// @typecheck strict
/**
 * Login Routes — what the signed-in session reports about itself: the /user
 * payload (identity, encryption state, MFA enrolment, NC onboarding, feature
 * flags, org branding) and the consent centre. Split out of
 * auth/loginRoutes.js.
 */

const { settingValue } = require('../../config/serverSettings/current.mts');
const express = require('express');
const log = require('../../telemetry/log');
const router = express.Router();

const userStore = require('../../stores/userStore');
const { loadConfig } = require('../permissions');
const consentGuards = require('../consentGuards');
const { isEncryptionEnabledForUser, isSsoPinRequiredForUser } = require('../../stores/encryptionAvailability');
const { validate } = require('../../core/http/validate');
const { z } = require('../../utils/zod');
const { worded } = require('../../core/http/schemaParts');
const { sessionUser } = require('../../core/http/sessionUser');
const { isIdpSession, enrolmentRequired } = require('../secondFactorDuty.mts');
const { answerParkedSignIn } = require('./parkedSignIn.mts');
const { isHeldForApproval, isLoginBlockedAccount } = require('../accountStatusGate');

const ID_TEXT = 'Name the consent you want to change.';
const GRANTED_TEXT = 'Say whether the consent is given or withdrawn.';
// `granted` is REQUIRED and must be a real boolean. Reading it as
// `granted === true` would make "true", 1 and a body that forgot the field
// altogether all mean WITHDRAW — and this writes a consent ledger row, which is the
// record of what the person decided. A withdrawal filed as if they had asked
// for it is the one outcome this route must never produce by accident.
const OptionalConsentBody = z.object({
    id: worded(ID_TEXT).trim().min(1, ID_TEXT).max(200, ID_TEXT),
    granted: z.boolean({ error: GRANTED_TEXT }),
}).strict();

/**
 * Whether this session must enrol a second factor before it can go on. The
 * duty follows how THIS session was signed in: a session from an identity
 * provider's callback leaves the second factor to that provider; any other
 * session of an account with a password falls under the platform flag
 * (default on) or the organisation's duty, and an account an identity
 * provider created always does (auth/secondFactorDuty.mts). Never for an
 * account already enrolled. A failed read keeps the duty.
 * @param {import('express').Request} req
 * @param {NonNullable<Awaited<ReturnType<typeof userStore.getUser>>>} freshUser
 */
async function mfaSetupRequired(req, freshUser) {
    if (freshUser?.mfa_enabled) return false;
    if (isIdpSession(req.session)) return false;
    try {
        const configStore = require('../../stores/configStore');
        const { resolveOrgMfaRequired } = require('../../core/entitlements/orgMfaRequired');
        // The org flag can only ADD the duty; a missing org row reads as false.
        const flags = {
            platformRequired: ((await configStore.getConfig('require_mfa_for_password_accounts')) ?? true) !== false,
            orgRequired: !!(await resolveOrgMfaRequired(freshUser?.organizationId || null)),
        };
        return enrolmentRequired(freshUser, { isAdmin: !!req.session.isAdmin }, flags);
    } catch (_) { return !!freshUser?.passwordHash || !!req.session.isAdmin; }
}

/**
 * The Nextcloud onboarding state of the user's organisation: a pending binding
 * for an org admin to approve, whether the setup wizard still has to run (and
 * for whom), and the org's Nextcloud binding.
 * @param {import('express').Request} req
 * @param {NonNullable<Awaited<ReturnType<typeof userStore.getUser>>>} freshUser
 */
async function ncOnboardingState(req, freshUser) {
    if (!freshUser?.organizationId) return {};
    const isOrgAdmin = (freshUser?.orgRole === 'org_admin') || (freshUser?.role === 'admin') || !!req.session.isAdmin;
    // Pending NC binding — shown to org-admins so they can
    // approve a connector that's waiting to bind to this org.
    // Surfaced even when nc_instance_id is null because that's
    // exactly the state where adoption is pending.
    let pendingNcBinding = null;
    if (isOrgAdmin) {
        try {
            const row = await userStore.getPendingNcBindingForOrg(freshUser.organizationId);
            if (row) {
                pendingNcBinding = {
                    id: row.id,
                    ncBaseUrl: row.ncBaseUrl,
                    ncInstanceId: row.ncInstanceId,
                    ncAdminUid: row.ncAdminUid,
                    ncAdminEmail: row.ncAdminEmail,
                    themingName: row.themingName,
                    ncVersion: row.ncVersion,
                    expiresAt: row.expiresAt,
                };
            }
        } catch (e) { log.warn('[auth/user] pendingNcBinding lookup failed:', /** @type {Error} */ (e).message); }
    }
    const org = await userStore.getOrganization(freshUser.organizationId);
    if (!org?.nc_instance_id) {
        return pendingNcBinding ? { pendingNcBinding } : {};
    }
    const onboardingDone = !!org.nc_onboarding_completed_at;
    // ncOrg is the org-level binding info — present iff the org
    // was provisioned through Nextcloud. SPA uses this to gate
    // settings sections that don't apply when identity is
    // delegated to NC (sign-in method, allowed domains, etc.).
    return {
        ncOnboardingNeeded: !onboardingDone && isOrgAdmin,
        ncOnboardingPending: !onboardingDone && !isOrgAdmin,
        isOrgAdmin,
        organizationName: org.name || null,
        pendingNcBinding,
        ncOrg: {
            instanceId: org.nc_instance_id,
            baseUrl: org.nc_base_url || null,
            adminUid: org.nc_admin_uid || null,
            syncMode: org.nc_sync_mode || 'mirror_all',
            lastSyncAt: org.nc_last_sync_at || null,
            provisionedAt: org.nc_provisioned_at || null,
            onboardingCompletedAt: org.nc_onboarding_completed_at || null,
        },
    };
}

/**
 * The feature flags the SPA reads, from the environment and configStore.
 */
async function featureFlags() {
    const configStore = require('../../stores/configStore');
    const notebooksEnabled = await configStore.getConfig('feature_notebooks_enabled');
    const projectsEnabled = await configStore.getConfig('feature_projects_enabled');
    const askAiEnabled = await configStore.getConfig('feature_ask_ai_enabled');
    const exportEnabled = await configStore.getConfig('feature_export_enabled');
    const openInNotebookEnabled = await configStore.getConfig('feature_open_in_notebook_enabled');
    const notebooksMenuEnabled = await configStore.getConfig('feature_notebooks_menu_enabled');
    return {
        tasks: settingValue('ENABLE_TASKS') !== 'false',
        monitoring: settingValue('ENABLE_MONITORING') !== 'false',
        meeting_notes: settingValue('ENABLE_MEETING_NOTES') !== 'false',
        templates: settingValue('ENABLE_TEMPLATES') !== 'false',
        notebooks: notebooksEnabled !== false && notebooksEnabled !== 'false',
        projects: projectsEnabled !== false && projectsEnabled !== 'false',
        askAi: askAiEnabled !== false && askAiEnabled !== 'false',
        export: exportEnabled !== false && exportEnabled !== 'false',
        openInNotebook: openInNotebookEnabled !== false && openInNotebookEnabled !== 'false',
        notebooksMenu: notebooksMenuEnabled !== false && notebooksMenuEnabled !== 'false',
        deploymentMode: process.env.DEPLOYMENT_MODE || 'cloud',
        // The separate host rich visuals in chat load their frames from (routes/sandboxFrame.mts), or null: srcdoc frames.
        sandboxOrigin: require('../../core/conversation/sandboxOrigin.mts').sandboxOrigin(),
    };
}

/** @param {import('express').Request} req */
async function sessionEncryption(req) {
    const enabled = await isEncryptionEnabledForUser(sessionUser(req).id);
    // Managed encryption uses the organisation's key. Only zero-knowledge
    // encryption needs a key from the session or an encryption PIN.
    const needsUserKey = enabled && await isSsoPinRequiredForUser(sessionUser(req).id);
    return {
        needsUserKey,
        encryptionEnabled: enabled,
        needsEncryptionSetup: needsUserKey && !!req.session.needsEncryptionSetup,
        needsEncryptionPin: needsUserKey && !!req.session.needsEncryptionPin,
    };
}

/**
 * Older password sessions awaiting approval were issued without a key.
 * The password is needed again to open their zero-knowledge data.
 * @param {import('express').Request['session']} session
 * @param {boolean} pendingApproval
 * @param {Awaited<ReturnType<typeof sessionEncryption>>} encryption
 */
function missingApprovalSessionKey(session, pendingApproval, encryption) {
    return session.pendingApproval && !pendingApproval && encryption.needsUserKey
        && !session.encryptionKey && !session.opaqueMode
        && !encryption.needsEncryptionSetup && !encryption.needsEncryptionPin;
}

// Get current user info
router.get('/user', async (req, res) => {
    // A password sign-in parked at second-factor enrolment is answered first.
    if (await answerParkedSignIn(req, res)) return;
    if (req.session.isAuthenticated && req.session.user) {
        const config = await loadConfig();
        const freshUser = await userStore.getUser(req.session.user.id);
        const pendingApproval = isHeldForApproval(freshUser);
        const encryption = freshUser && !isLoginBlockedAccount(freshUser) ? await sessionEncryption(req) : null;

        if (!freshUser || !encryption || missingApprovalSessionKey(req.session, pendingApproval, encryption)) {
            req.session.destroy((err) => {
                if (err) log.error('Session destroy error:', err);
            });
            return res.json({
                authenticated: false,
                isOAuthConfigured: !!(config.oauth.clientId && config.oauth.clientSecret),
                oauthProviders: config.oauth.providers || [],
            });
        }

        res.json({
            authenticated: true,
            user: {
                id: req.session.user.id,
                ...require('../../core/conversation/oneSpaceCapabilities.mts').oneSpaceCapabilities(req),
                displayName: freshUser?.displayName || req.session.user.displayName || req.session.user['display-name'] || req.session.user.displayname || req.session.user.id,
                firstName: freshUser?.firstName || req.session.user.firstName || '',
                lastName: freshUser?.lastName || req.session.user.lastName || '',
                email: freshUser?.email || req.session.user.email,
                isAdmin: req.session.isAdmin || freshUser?.role === 'admin' || false,
                role: freshUser?.role || req.session.user.role || 'user',
                avatar: freshUser?.avatar || req.session.user.avatar || req.session.user.picture || null,
                avatarType: freshUser?.avatarType || req.session.user.avatarType || (req.session.user.picture ? 'url' : null),
                // A connector-hydrated session must keep reporting the LOGIN
                // provider (frontend branches on this, e.g. SSO-only UI) —
                // oauthProvider only counts when it came from an SSO login.
                provider: req.session.user.provider
                    || (req.session.oauthTokenSource !== 'connector' ? req.session.oauthProvider : null)
                    || 'local',
                organizationId: freshUser?.organizationId || '',
                orgRole: freshUser?.orgRole || '',
                // Simple Mode is retired: always off for the clients that read
                // this field (installed mobile apps among them). The stored
                // choice is kept, not deleted; the SPA tells a member who had
                // it on, once, that it is gone, and these two facts say
                // whether that is still due.
                simpleMode: false,
                ...(await (async () => {
                    try {
                        const configStore = require('../../stores/configStore');
                        const id = sessionUser(req).id;
                        return {
                            retiredSimpleMode: !!(await configStore.getConfig(`simple_mode_user_${id}`)),
                            retiredSettingsNoticeSeen: !!(await configStore.getConfig(`retired_settings_notice_seen_user_${id}`)),
                        };
                    } catch (_) { return { retiredSimpleMode: false, retiredSettingsNoticeSeen: true }; }
                })()),
                // Memory master switch (Settings → Memory). The client treats
                // absent as ON, so this only has to be right for someone who
                // turned it off — and must not flash their switch back on
                // after a reload. Fail open like the policy itself does.
                memoryEnabled: await (async () => {
                    try {
                        const { isMemoryEnabledForUser } = require('../../core/memory/memoryPolicy');
                        return await isMemoryEnabledForUser(sessionUser(req).id);
                    } catch (_) { return true; }
                })(),
                // The user's own opt-in for sensitive topics (Settings → Memory).
                // Fails closed: sensitive memory stays off on any error.
                memorySensitiveOptIn: await (async () => {
                    try {
                        const { memorySensitiveOptInKey } = require('../../core/memory/memoryPolicy');
                        const configStore = require('../../stores/configStore');
                        return (await configStore.getConfig(memorySensitiveOptInKey(sessionUser(req).id))) === true;
                    } catch (_) { return false; }
                })(),
                // The organisation's memory policy, so the SPA can show
                // "turned off by your organisation". Fail open like the policy.
                ...(await (async () => {
                    try {
                        const { getOrgMemorySettings } = require('../../core/memory/memoryPolicy');
                        const org = await getOrgMemorySettings(sessionUser(req).organizationId || null);
                        return { orgMemoryEnabled: org.enabled, sensitiveOptInAllowed: org.sensitiveOptInAllowed };
                    } catch (_) { return { orgMemoryEnabled: true, sensitiveOptInAllowed: false }; }
                })())
            },
            isOAuthConfigured: !!(config.oauth.clientId && config.oauth.clientSecret),
            encryptionEnabled: encryption.encryptionEnabled,
            needsEncryptionSetup: encryption.needsEncryptionSetup,
            needsEncryptionPin: encryption.needsEncryptionPin,
            // Organisation membership for SSO users
            noOrganization: req.session.noOrganization || false,
            isConsumerAccount: !freshUser?.organizationId && !req.session.noOrganization && (process.env.DEPLOYMENT_MODE || 'cloud') === 'cloud',
            pendingApproval,
            // Forced MFA enrollment for a session signed in with a password.
            // Derived LIVE from the fresh DB row, so it self-clears the moment
            // the user enrols. A session from an identity provider is exempt
            // (that provider owns its second factor); having SSO on the account
            // exempts nothing. A new password sign-in that must enrol is parked
            // on the server (answerParkedSignIn); this covers sessions whose
            // duty started later.
            mfaSetupRequired: await mfaSetupRequired(req, freshUser),
            // NC App Store onboarding wizard gate. When the connector has
            // bootstrapped a fresh org but the admin hasn't completed the
            // 4-step setup wizard yet, we surface that to the SPA so it
            // renders <NcOnboardingWizard/> for the admin and a "Setup in
            // progress" screen for everyone else in that org.
            ...(await ncOnboardingState(req, freshUser)),
            // Feature flags from env + configStore
            featureFlags: await featureFlags(),
            // Org branding (logo + name) for self-hosted white-label rendering
            // in the sidebar / loading screens. Cloud users see the same data
            // but the frontend only swaps the logo when deploymentMode is
            // 'self-hosted', so leaving it populated everywhere is harmless.
            organization: await (async () => {
                try {
                    const orgId = freshUser?.organizationId;
                    if (!orgId) return null;
                    const org = await userStore.getOrganization(orgId);
                    if (!org) return null;
                    return { id: org.id, name: org.name || null, logo: org.logo || null };
                } catch (e) { return null; }
            })(),
            // Org-level enabled integrations
            enabledIntegrations: await (async () => {
                try {
                    const orgId = freshUser?.organizationId;
                    if (!orgId) return null;
                    const org = await userStore.getOrganization(orgId);
                    // Org override, else the global default; null = all enabled.
                    const { resolveOrgAllowList } = require('../../core/integrations/enabledIntegrations');
                    return await resolveOrgAllowList(org);
                } catch (e) { return null; }
            })(),
        });
    } else {
        const config = await loadConfig();
        res.json({
            authenticated: false,
            user: null,
            isOAuthConfigured: !!(config.oauth.clientId && config.oauth.clientSecret)
        });
    }
});

// GET /auth/consents — consent status for the settings consent center.
// Returns the optional (marketing / biometric) consents with current state.
router.get('/consents', async (req, res) => {
    if (!req.session.isAuthenticated || !req.session.user) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    const documentRegistry = require('../../legal/documentRegistry');
    const freshUser = await userStore.getUser(req.session.user.id);
    if (!freshUser) return res.status(401).json({ error: 'Not authenticated' });

    const optState = await userStore.getOptionalConsents(freshUser.id);
    const optional = documentRegistry.optionalConsents()
        .filter(c => c.enabled !== false)
        .map(c => ({
            id: c.id,
            category: c.category,
            version: c.version,
            labelKey: c.labelKey || null,
            granted: !!(optState[c.id] && optState[c.id].granted),
            updatedAt: (optState[c.id] && optState[c.id].updatedAt) || null,
        }));

    res.json({ optional });
});

// POST /auth/consents/optional — grant/withdraw an optional (marketing) consent.
// body: { id, granted }. Records a grant/withdraw ledger row and updates state.
router.post('/consents/optional', validate({ body: OptionalConsentBody }), async (req, res) => {
    if (!req.session.isAuthenticated || !req.session.user) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    const documentRegistry = require('../../legal/documentRegistry');
    const { id, granted } = req.body;
    const consent = documentRegistry.getOptionalConsent(id);
    if (!consent || consent.enabled === false) {
        return res.status(400).json({ error: 'Unknown consent' });
    }
    const freshUser = await userStore.getUser(req.session.user.id);
    if (!freshUser) return res.status(401).json({ error: 'Not authenticated' });

    await userStore.recordConsentAcceptance({
        userId: freshUser.id,
        email: freshUser.email,
        accountType: freshUser.organizationId ? 'org' : 'consumer',
        docId: consent.id,
        docVersion: consent.version,
        docSha256: null,
        method: granted ? 'consent_grant' : 'consent_withdraw',
        route: req.originalUrl,
        ip: consentGuards.auditClientIp(req),
        userAgent: req.headers['user-agent'] || null,
        organizationId: freshUser.organizationId || null,
    });

    const state = await userStore.getOptionalConsents(freshUser.id);
    state[consent.id] = { granted, version: consent.version, updatedAt: new Date().toISOString() };
    await userStore.setOptionalConsents(freshUser.id, state);

    // Withdrawal must CASCADE for special-category data: keeping a
    // biometric voiceprint after its Art. 9(2)(a) consent is withdrawn has
    // no lawful basis, so the template goes at the same moment the flag
    // flips. Best-effort — the consent state is the record of intent and
    // must be persisted even if the delete hiccups.
    if (consent.id === documentRegistry.VOICEPRINT_CONSENT_ID && !granted) {
        try {
            const removed = await require('../../stores/voiceprintStore').deleteVoiceprintForUser(freshUser.id);
            if (removed) log.info(`[consents/optional] Voiceprint deleted for ${freshUser.id} on consent withdrawal`);
        } catch (e) {
            log.error('[consents/optional] voiceprint deletion on withdrawal failed:', /** @type {Error} */ (e).message);
        }
    }

    res.json({ success: true, id: consent.id, granted });
});

module.exports = router;
