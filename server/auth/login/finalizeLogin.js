// @typecheck strict
/**
 * Login Routes — the shared tail of a password login: the unverified/waitlist
 * gates, DEK derivation and session establishment. Split out of
 * auth/loginRoutes.js; called by both /admin-login and /mfa/verify-login.
 */

const userStore = require('../../stores/userStore');
const { loadConfig } = require('../permissions');
const { getOrCreateUserDEKCompat, getOrCreateSSOUserDEKCompat } = require('../encryption');
const { isSsoAccount, enrolmentAnswer } = require('../secondFactorDuty.mts');
const { establishSession } = require('../establishSession');
const { canSkipApproval, canSkipEmailVerification } = require('../signupGuards');
const { recordAuthEvent } = require('../../telemetry/metrics');
const { isLoginBlockedAccount, REFUSAL } = require('../accountStatusGate');
const { auditLoginBlocked } = require('../loginAudit');
const { padFailureResponse } = require('../loginThrottle');
const { isOpaqueAccount, migrationOffer, noteLegacyLogin, afterKeyInSession } = require('../opaqueAccount.mts');

/**
 * Check if encryption is enabled for a user based on their org's subscription plan.
 * Encryption is a paid feature — disabled by default unless plan explicitly includes it.
 */
// Strict opt-in, unchanged in spirit: no admin bypass, and an org with no
// entitlement never gets a forced PIN-setup screen.
//
// Reading `allowed_features` directly would cover only the plan-grant half of
// entitlement. An org entitled through its licence TIER — the normal case for
// an enterprise licence, and the ONLY case on self-hosted where subscriptions
// are never consulted — would pass the admin-side gate in adminRoutes and fail
// here. The org could then be switched to `zk`, whose only key source is the
// session DEK derived below, and every message would be written in plaintext
// with nothing but a console.error to show for it.
//
// One definition, shared with the admin gate and with oauthRoutes.
const { isEncryptionEnabledForUser, isSsoPinRequiredForUser } = require('../../stores/encryptionAvailability');
const log = require('../../telemetry/log');
const { isPlatformOperator } = require('../platformOperator');

/**
 * Establish the authenticated session after credentials (and MFA, when
 * enabled) have been verified. Extracted from /admin-login so the MFA
 * verify-login path reuses the exact same session-completion logic
 * (waitlist gate, DEK derivation, recovery-key surfacing).
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{ user: Record<string, any>, isAdmin: boolean, storedUser?: Record<string, any> | null, password?: string, derived?: DerivedDek, startedAt?: number, sessionExtra?: Record<string, unknown> }} opts
 */
// `startedAt` is the timestamp the CALLER took at the top of its handler, so a
// refusal here is padded to the same floor as a wrong password. Callers that
// do not pass one still get a floor, measured from entry into this function —
// shorter, but never zero.
// `sessionExtra` lands on the established session of the success exits only
// (a second factor's `mfaVerifiedAt`, see login/pendingMfa.js); a refusal or a
// gate writes none of it. `derived` is the DEK step already done — by the
// password step before it parked the login for the second factor — so the
// password itself does not have to be kept until then; without it the step
// runs here, from `password`.
async function finalizeLogin(req, res, { user, isAdmin, storedUser, password, derived, startedAt = Date.now(), sessionExtra = {} }) {
    // Session establishment happens at the success exits via establishSession
    // (H11). Deliberately NO session writes here: the DEK path below can still
    // return 401, and pre-writing isAuthenticated=true let express-session
    // auto-persist a half-authenticated session at response end.
    const sessionUser = { ...user, isAdmin };

    // Two gates, two DIFFERENT predicates — see auth/signupGuards.js for why
    // conflating them was a vulnerability. Approval exempts org founders;
    // verification does not.
    const isOwnerOrAdmin = canSkipApproval(storedUser, isAdmin);

    // ── Block suspended accounts ──
    // FIRST, and with no exemption. The gates below are states on the way in
    // (not verified yet, not approved yet) and carry founder/admin exemptions;
    // `suspended` is a decision somebody made about an account that already had
    // access, so an exemption would mean "you may suspend anyone except the
    // people most worth suspending". See auth/accountStatusGate.js.
    //
    // Same 401 + "Invalid credentials" as a wrong password: a distinct message
    // would confirm the account exists and was singled out to anyone holding a
    // working password. And the failure floor applies, so this refusal cannot be
    // told from a wrong password by how long it took (auth/loginThrottle.js).
    if (isLoginBlockedAccount(storedUser)) {
        recordAuthEvent({ kind: 'login', status: 'blocked' });
        // Written before the floor, so the wait already owed absorbs it and the
        // refusal cannot be told apart by how long it took. A suspended account
        // still being signed into is the row an auditor looks for by name.
        await auditLoginBlocked(req, {
            // isLoginBlockedAccount is true only for a stored row.
            userId: /** @type {Record<string, any>} */ (storedUser).id, organizationId: /** @type {Record<string, any>} */ (storedUser).organizationId || null,
            method: 'password', reason: `account_${/** @type {Record<string, any>} */ (storedUser).status}`,
        });
        await padFailureResponse(startedAt);
        return res.status(REFUSAL.status).json(REFUSAL.body);
    }

    // Counted here rather than on entry: counting before the gates below would
    // record a refused sign-in as a successful one, which is misleading now that
    // one of the gates is a security decision. The unverified/waitlist exits are
    // unrecorded; changing that is a metrics question, not this one.
    recordAuthEvent({ kind: 'login', status: 'ok' });

    // ── Block unverified accounts ──
    // A fresh signup whose email isn't confirmed yet cannot log in. Distinct
    // from waitlist/pending so the SPA shows a "verify your email / resend"
    // state, not "awaiting approval". No DEK is derived here — that happens on
    // the first real login after verification flips the row to 'active'.
    if (storedUser && storedUser.status === 'unverified' && !canSkipEmailVerification(storedUser, isAdmin)) {
        req.session.isAuthenticated = false;
        req.session.isAdmin = false;
        req.session.user = /** @type {Express.Session['user']} */ (/** @type {unknown} */ (null)); // cleared for the next sign-in
        return req.session.save(/** @param {Error | undefined} err */ (err) => {
            if (err) log.error('Session save error:', err);
            res.json({ success: false, emailVerificationRequired: true });
        });
    }
    if (storedUser && (storedUser.status === 'waitlist' || storedUser.status === 'pending') && !isOwnerOrAdmin) {
        // H11: rotate the session id on establishment (session fixation).
        try {
            await establishSession(req, {
                user: sessionUser, isAdmin, extra: { pendingApproval: true },
                audit: {
                    method: 'password', organizationId: storedUser?.organizationId || null,
                    details: { pendingApproval: true },
                },
            });
        } catch (err) {
            log.error('Session save error:', err);
        }
        return res.json({ success: true, pendingApproval: true, user: sessionUser, ...enrolmentAnswer(req.session) });
    }
    // Derive and store encryption key — only when encryption is enabled for user's plan
    const dek = derived !== undefined ? derived : await prepareLoginDek(user, password);
    if (dek === null) {
        // Encryption disabled for this user's plan — skip DEK
        try {
            await establishSession(req, {
                user: sessionUser, isAdmin, extra: { ...sessionExtra },
                // The session-user shape has no organisation; the stored row does.
                audit: { method: 'password', organizationId: storedUser?.organizationId || null },
            });
        } catch (err) {
            log.error('Session save error:', err);
        }
        return res.json({ success: true, user: sessionUser, ...enrolmentAnswer(req.session), ...opaqueAnswer(req, storedUser, null) });
    }

    if (dek === false) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }
    await establishSession(req, {
        user: sessionUser, isAdmin, extra: { ...sessionKeyFields(dek), ...sessionExtra },
        audit: { method: 'password', organizationId: storedUser?.organizationId || null },
    });
    // Include recovery key in response if DEK was just created or migrated
    // The user's KEM key and the grants that waited for it, best effort (auth/opaqueAccount.mts).
    // A recovery key comes with a key made just now (or a legacy key moved, the same key).
    await afterKeyInSession(req.session, { freshKey: 'recoveryKey' in dek && !!dek.recoveryKey });
    /** @type {{ success: boolean, user: Record<string, any>, recoveryKey?: string, mfaSetupRequired?: true }} */
    const response = { success: true, user: sessionUser, ...enrolmentAnswer(req.session), ...opaqueAnswer(req, storedUser, dek.encryptionKey ?? null) };
    if ('recoveryKey' in dek && dek.recoveryKey) response.recoveryKey = dek.recoveryKey;
    return res.json(response);
}

/**
 * What a password sign-in tells the client about OPAQUE (auth/opaqueAccount.mts): that the
 * account is on OPAQUE already (this was the fallback; the client remembers it), or the move to
 * offer now (the DEK to wrap under the new export key), or nothing. Counts the sign-in as a
 * legacy one either way.
 * @param {import('express').Request} req
 * @param {Record<string, any> | null | undefined} storedUser
 * @param {string | null} encryptionKey
 * @returns {{ opaqueAccount?: true, opaqueMigration?: { dek: string | null } }}
 */
function opaqueAnswer(req, storedUser, encryptionKey) {
    if (!storedUser || isSsoAccount(storedUser)) return {};
    if (isOpaqueAccount(storedUser)) {
        noteLegacyLogin('opaque_fallback');
        return { opaqueAccount: true };
    }
    noteLegacyLogin('password');
    const offer = migrationOffer(req, storedUser, encryptionKey);
    return offer ? { opaqueMigration: offer } : {};
}

/**
 * The session fields of a derived key: the key itself, or for an account an
 * identity provider created, the same PIN/setup gates its own sign-in sets.
 * @param {Exclude<DerivedDek, null | false>} dek
 * @returns {Record<string, unknown>}
 */
function sessionKeyFields(dek) {
    if (!('ssoKey' in dek)) return { encryptionKey: dek.encryptionKey };
    return {
        ...(dek.encryptionKey ? { encryptionKey: dek.encryptionKey } : {}),
        ...(dek.needsEncryptionSetup ? { needsEncryptionSetup: true } : {}),
        ...(dek.needsEncryptionPin ? { needsEncryptionPin: true } : {}),
    };
}

/**
 * The key of an account an identity provider created, signed in with its
 * password: exactly what its own sign-in gets (auth/oauth/ssoSessionSetup.js),
 * from the slot that sign-in keeps. The password never wraps or replaces that
 * key, so both ways in read the same data.
 * @param {string} userId
 * @returns {Promise<{ ssoKey: true, encryptionKey?: string, needsEncryptionSetup?: boolean, needsEncryptionPin?: boolean }>}
 */
async function ssoAccountKey(userId) {
    const pinRequired = await isSsoPinRequiredForUser(userId);
    const result = await getOrCreateSSOUserDEKCompat(userId, pinRequired);
    return { ssoKey: true, ...result };
}

/**
 * The DEK step of a password login: `null` when encryption is not enabled
 * for this account (no key, no session field), `false` when the key could not
 * be derived or created from the verified password (the login is refused),
 * else the key and — when it was just created or migrated — the recovery key
 * the person is shown once. An account an identity provider created keeps
 * its own key (ssoAccountKey).
 *
 * Run by finalizeLogin, or by the password step BEFORE it parks the login
 * for a second factor, so that what waits in the session is the key and not
 * the password.
 *
 * @typedef {null | false | { encryptionKey: string, recoveryKey?: string } | Awaited<ReturnType<typeof ssoAccountKey>>} DerivedDek
 * @param {Record<string, any>} user
 * @param {string | undefined} password
 * @returns {Promise<DerivedDek>}
 */
async function prepareLoginDek(user, password) {
    const encryptionEnabled = await isEncryptionEnabledForUser(user.id);
    if (!encryptionEnabled) return null;
    if (!isPlatformOperator(user) && isSsoAccount(await userStore.getUser(user.id))) return ssoAccountKey(user.id);

    // Ensure admin user exists in users table (for DEK storage)
    if (isPlatformOperator(user)) {
        const adminRow = await userStore.getUser('admin');
        if (!adminRow) {
            const config = await loadConfig();
            await userStore.createUser({
                id: 'admin', username: 'admin', displayName: 'Administrator',
                passwordHash: config.admin.passwordHash, role: 'admin', groups: [],
                // The hash is copied out of the config, where it has been
                // sitting since setup — nothing about this login changed the
                // credential, so the row must not be dated as if it did.
                credentialUnchanged: true,
            });
        }
    }

    const result = await getOrCreateUserDEKCompat(user.id, /** @type {string} */ (password));
    if (!result) return false;
    return { encryptionKey: result.encryptionKey, ...(result.recoveryKey ? { recoveryKey: result.recoveryKey } : {}) };
}

module.exports = { finalizeLogin, prepareLoginDek };
