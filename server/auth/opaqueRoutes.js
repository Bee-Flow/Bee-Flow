// @typecheck strict
/**
 * OPAQUE v2: password sign-in and the encryption PIN without the server ever seeing either.
 *
 * Mounted at /auth/opaque. The routes live under /v2; the first version's paths answer 410, so an
 * old phone falls back to the password and PIN routes it already knows. Every route is behind the
 * transport seal (pqSeal('opaque.*')).
 *
 *   Password   POST /v2/login/start, /v2/login/finish        sign in
 *              POST /v2/register/start, /v2/register/finish  move to OPAQUE (first sign-in after
 *                                                           this version) or change the password
 *   PIN        POST /v2/pin/register/start|finish            set, move or change the PIN
 *              POST /v2/pin/login/start|finish               unlock the key
 *
 * The OPAQUE identifier is always the user id (`<id>:pin` for the PIN). The DEK is wrapped by the
 * client under a key from the OPAQUE export key (shared/opaqueKeys); at a sign-in or unlock the
 * client hands it to the server's session inside the sealed finish request, under one more AES
 * layer keyed by the OPAQUE session key and bound to that sign-in. The session key itself is
 * never sent back.
 *
 * Account state (kdfMode, the retention of the legacy material, the move offer) is
 * ./opaqueAccount.mts; the server setup is ./opaqueServerSetup.mts.
 */

const express = require('express');
const log = require('../telemetry/log');
const {
    getPendingLogin, setPendingLogin, deletePendingLogin, attemptAlreadyCounted, markAttemptCounted,
    fakeIdentifier, fakeWrappedDEK, readEnvelope,
    RegisterStartBody, RegisterFinishBody, LoginStartBody, LoginFinishBody, PinRegisterFinishBody, PinLoginStartBody,
    RetiredV1Body,
} = require('./opaqueSupportRoutes');
const router = express.Router();
const crypto = require('crypto');
const opaque = require('@serenity-kit/opaque');
const userStore = require('../stores/userStore');
const { requireAuth } = require('./permissions');
const { recordAuthEvent } = require('../telemetry/metrics');
const { settleOpaqueFirstFactor } = require('./login/pendingMfa');
const { requireRecentAuth } = require('./recentAuth');
const { requireCredentialProof, endOtherSessions, opaquePasswordUsable, refusedForSsoAccount } = require('./opaqueCredentialGuards');
const { isLoginBlockedAccount } = require('./accountStatusGate');
const { perUserRateLimit } = require('../utils/perUserRateLimit');
const loginThrottle = require('./loginThrottle');
const { auditLoginFailure, auditLoginBlocked } = require('./loginAudit');
const { isServerSetupUsable, SETUP_INVALID_BODY } = require('./opaqueSetup');
const { loadServerSetup, getServerSetup } = require('./opaqueServerSetup.mts');
const { isOpaqueAccount, OPAQUE_V2, LEGACY_WIPE, afterKeyInSession } = require('./opaqueAccount.mts');
const { pqSeal, isPqSealed } = require('./pqSeal/middleware.mts');
const { validate } = require('../core/http/validate');
const { OPAQUE_SUITE, openDekForSession, wipe } = require('../shared/opaqueKeys/index.mjs');

// Brute-force and abuse brakes. The sign-in routes are reachable without a session, so they key
// on the address (perUserRateLimit falls back to req.ip); registration keys on the session user.
const opaqueLoginLimiter = perUserRateLimit({ windowMs: 15 * 60_000, max: 30, name: 'opaque-login' });
const opaqueRegisterLimiter = perUserRateLimit({ windowMs: 60 * 60_000, max: 10, name: 'opaque-register' });

/** How recent the OPAQUE proof of the old password must be for a password change. */
const CHANGE_PROOF_MS = 5 * 60_000;

/** The account a submitted identifier names: by id, then by e-mail address. @param {string} username */
const findAccount = async (username) => (await userStore.getUser(username)) || (username.includes('@') ? userStore.getUserByEmail(username) : null);

/** @param {import('express').Request} req */
const sessionUserId = (req) => /** @type {NonNullable<typeof req.session.user>} */ (req.session.user).id;

/**
 * The setup loaded and readable, first on every route that uses it: the 503 is then the same for
 * every caller and every name. Answered here rather than thrown: the terminal handler logs every
 * 5xx, and an unreadable setup is already reported once.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function ensureReady(req, res, next) {
    try {
        await loadServerSetup();
    } catch (err) {
        log.error('[OPAQUE] the server setup could not be loaded:', /** @type {Error} */ (err).message);
        return res.status(503).json({ error: 'OPAQUE is not ready on this server', code: 'opaque_not_ready' });
    }
    if (!isServerSetupUsable()) return res.status(503).json({ ...SETUP_INVALID_BODY });
    return next();
}

// Warm the setup at boot; a failure is answered per request by ensureReady.
opaque.ready.then(() => loadServerSetup()).then(() => log.info('[OPAQUE] v2 ready')).catch((err) => {
    log.warn('[OPAQUE] the server setup did not load at boot; every request retries it:', /** @type {Error} */ (err).message);
});

/**
 * The DEK the client handed over for the session, or null.
 * @param {unknown} sealedDEK @param {string} sessionKey @param {string} loginId
 */
function sessionDekFrom(sealedDEK, sessionKey, loginId) {
    if (!sealedDEK) return null;
    const dek = openDekForSession(sealedDEK, sessionKey, loginId);
    if (!dek) {
        log.warn('[OPAQUE] the DEK sent for the session did not open; the session goes without it');
        return null;
    }
    const encoded = Buffer.from(dek).toString('base64');
    wipe(dek);
    return encoded;
}

/**
 * The session already signed in has just proven its OPAQUE password again: a password change may
 * follow (CHANGE_PROOF_MS). No new session, no second factor again, the key in it untouched.
 * @param {import('express').Request} req @param {import('express').Response} res
 */
function proveSession(req, res) {
    req.session.opaqueLoginAt = Date.now();
    return req.session.save((err) => {
        if (err) log.error('Session save error:', err);
        res.json({ success: true });
    });
}

// ============================================================
// The first version: gone
// ============================================================

const V1_PATHS = ['/register/start', '/register/finish', '/login/start', '/login/finish',
    '/pin/register/start', '/pin/register/finish', '/pin/login/start', '/pin/login/finish'];
for (const path of V1_PATHS) {
    router.post(path, validate({ body: RetiredV1Body }), (/** @type {import('express').Request} */ _req, /** @type {import('express').Response} */ res) => {
        res.status(410).json({ error: 'This sign-in method was replaced. Update the app.', code: 'opaque_v1_retired' });
    });
}

// ============================================================
// Password: sign in
// ============================================================

router.post('/v2/login/start', ensureReady, opaqueLoginLimiter, pqSeal('opaque.login.start'), validate({ body: LoginStartBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const startedAt = Date.now();
    const { username, startLoginRequest, loginAttemptId } = req.body;

    const gate = await loginThrottle.checkLoginAllowed(req, username);
    if (!gate.allowed) {
        recordAuthEvent({ kind: 'opaque_login', status: 'blocked' });
        await auditLoginBlocked(req, { identifier: username, method: 'opaque', reason: 'throttled' });
        return loginThrottle.denyLogin(res, gate.retryAfterSec);
    }

    const user = await findAccount(username);
    const resolvedUserId = user ? user.id : null;
    const accountGate = await loginThrottle.checkLoginAllowed(req, username, { accountId: resolvedUserId });
    if (!accountGate.allowed) {
        recordAuthEvent({ kind: 'opaque_login', status: 'blocked' });
        await auditLoginBlocked(req, { identifier: username, method: 'opaque', reason: 'throttled' });
        await loginThrottle.padFailureResponse(startedAt);
        return loginThrottle.denyLogin(res, accountGate.retryAfterSec);
    }

    // No account, no record, or not on OPAQUE: the library's dummy answer under a stand-in
    // identifier, indistinguishable from a real one (opaqueSupportRoutes.js).
    const usable = await opaquePasswordUsable(username, user);
    const real = usable && user ? user : null;
    const { serverLoginState, loginResponse } = opaque.server.startLogin({
        serverSetup: getServerSetup(),
        userIdentifier: real ? real.id : fakeIdentifier(username),
        registrationRecord: real ? real.opaqueRecord : null,
        startLoginRequest,
    });

    // The client checks the answer on its own, so the attempt is counted here, once: a success at
    // the finish clears it, and the password route does not count it again (loginAttemptId).
    const attemptId = loginAttemptId || crypto.randomUUID();
    if (!(await attemptAlreadyCounted(attemptId, username))) {
        await markAttemptCounted(attemptId, username);
        const outcome = await loginThrottle.recordLoginFailure(req, username, { accountId: resolvedUserId });
        if (outcome.locked) {
            await loginThrottle.padFailureResponse(startedAt);
            return loginThrottle.denyLogin(res, outcome.retryAfterSec);
        }
    }

    const loginId = crypto.randomUUID();
    await setPendingLogin(loginId, { serverLoginState, username, absent: !real, userId: real ? real.id : null });

    // A real account without a key gets a stand-in too: absence must not show in this field.
    const wrappedDEK = (real && readEnvelope(real.opaqueWrappedDEK)) || fakeWrappedDEK(username);
    res.json({ loginResponse, loginId, wrappedDEK });
});

router.post('/v2/login/finish', opaqueLoginLimiter, pqSeal('opaque.login.finish'), validate({ body: LoginFinishBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const startedAt = Date.now();
    const { loginId, finishLoginRequest, sealedDEK } = req.body;

    const pending = await getPendingLogin(loginId);
    if (!pending || pending.isPinLogin) {
        return res.status(400).json({ error: 'Login session expired or invalid' });
    }
    await deletePendingLogin(loginId);

    // One exit for every failure: same status, body and floor. The attempt was counted at the start.
    const fail = async (/** @type {string | null} */ logLine) => {
        if (logLine) log.warn(`[OPAQUE] ${logLine}`);
        recordAuthEvent({ kind: 'opaque_login', status: 'fail' });
        await auditLoginFailure(req, {
            userId: pending.userId || null, identifier: pending.username, method: 'opaque', reason: 'invalid_credentials',
        });
        await loginThrottle.padFailureResponse(startedAt);
        return res.status(401).json({ error: 'Invalid credentials' });
    };

    try {
        if (pending.absent) return await fail(null);
        const { sessionKey } = opaque.server.finishLogin({ finishLoginRequest, serverLoginState: pending.serverLoginState });
        if (!sessionKey) return await fail(null);

        const user = await userStore.getUser(pending.userId);
        if (!user || !isOpaqueAccount(user)) return await fail(null);
        // A suspended account reads as a wrong password, in body and in timing (accountStatusGate.js).
        if (isLoginBlockedAccount(user)) {
            recordAuthEvent({ kind: 'opaque_login', status: 'blocked' });
            return await fail(null);
        }

        // A re-authentication proves the password of the account this session is already signed
        // in as; anyone else's proves nothing here.
        if (req.body.reauth) {
            if (req.session.user?.id !== user.id) return await fail('re-authentication for another account');
            await loginThrottle.recordLoginSuccess(req, pending.username, { accountId: user.id });
            return proveSession(req, res);
        }

        recordAuthEvent({ kind: 'opaque_login', status: 'ok' });
        await loginThrottle.recordLoginSuccess(req, pending.username, { accountId: user.id });

        const encryptionKey = sessionDekFrom(sealedDEK, sessionKey, loginId);
        // The second factor, or the session (login/finalizeOpaqueLogin.js).
        return await settleOpaqueFirstFactor(req, res, { user, encryptionKey, userStore });
    } catch (err) {
        return await fail(`Login finish failed: ${/** @type {Error} */ (err).message}`);
    }
});

// ============================================================
// Password: move to OPAQUE, or change the password
// ============================================================

router.post('/v2/register/start', ensureReady, requireAuth, opaqueRegisterLimiter, pqSeal('opaque.register.start'), validate({ body: RegisterStartBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const userId = sessionUserId(req);
    const user = await userStore.getUser(userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (refusedForSsoAccount(res, user)) return undefined;
    const { registrationResponse } = opaque.server.createRegistrationResponse({
        serverSetup: getServerSetup(),
        userIdentifier: userId,
        registrationRequest: req.body.registrationRequest,
    });
    return res.json({ registrationResponse });
});

router.post('/v2/register/finish', ensureReady, requireAuth, opaqueRegisterLimiter, pqSeal('opaque.register.finish'), validate({ body: RegisterFinishBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const { registrationRecord, wrappedDEK } = req.body;
    const userId = sessionUserId(req);
    if (!requireCredentialProof(req, res, userId)) return undefined;
    const user = await userStore.getUser(userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (refusedForSsoAccount(res, user)) return undefined;

    const change = isOpaqueAccount(user);
    const hasKey = change ? !!user.opaqueWrappedDEK : !!user.wrappedDEK;
    if (hasKey && !wrappedDEK) {
        return res.status(400).json({ error: 'This account has an encryption key: send it wrapped under the new credential.', code: 'wrapped_dek_required' });
    }

    if (!change) {
        // The move: same password, same DEK, now under the export key. The legacy material stays
        // for the retention window (opaqueAccount.mts).
        if (!user.passwordHash) return res.status(409).json({ error: 'This account has no password to move.', code: 'no_password' });
        await userStore.updateUser(userId, {
            opaqueRecord: registrationRecord, opaqueWrappedDEK: wrappedDEK, opaqueSuite: OPAQUE_SUITE,
            kdfMode: OPAQUE_V2, legacyRetiredAt: new Date(),
        });
        recordAuthEvent({ kind: 'crypto_migrated', status: 'ok' });
        log.info(`[OPAQUE] account ${userId} moved to OPAQUE v2`);
        return res.json({ success: true, migrated: true });
    }

    // A password change: the old password was proven over OPAQUE in this session, just now.
    const provenAt = Number(req.session.opaqueLoginAt || 0);
    if (!provenAt || Date.now() - provenAt > CHANGE_PROOF_MS) {
        return res.status(403).json({ error: 'Confirm your current password first.', code: 'reauth_required' });
    }
    await userStore.updateUser(userId, {
        opaqueRecord: registrationRecord, opaqueWrappedDEK: wrappedDEK, opaqueSuite: OPAQUE_SUITE,
        passwordChangedAt: new Date(), ...LEGACY_WIPE,
    });
    delete req.session.opaqueLoginAt;
    await endOtherSessions(req, userId);
    log.info(`[OPAQUE] password changed for ${userId}`);
    return res.json({ success: true });
});

// ============================================================
// The encryption PIN of an account an identity provider made
// ============================================================

router.post('/v2/pin/register/start', ensureReady, requireAuth, opaqueRegisterLimiter, pqSeal('opaque.pin.register.start'), validate({ body: RegisterStartBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const { registrationResponse } = opaque.server.createRegistrationResponse({
        serverSetup: getServerSetup(),
        userIdentifier: `${sessionUserId(req)}:pin`,
        registrationRequest: req.body.registrationRequest,
    });
    res.json({ registrationResponse });
});

/**
 * What a PIN registration writes, from the account's state: a first PIN (with its recovery wrap
 * and salt), the move of a legacy PIN (unlocked in this session by the old routes; same DEK, the
 * recovery wrap kept, the legacy wrap retired), or a new PIN (the legacy wrap wiped at once).
 * @param {Record<string, any>} existing @param {Record<string, any>} body @param {boolean} move @param {boolean} hasKey
 */
function pinUpdates(existing, body, move, hasKey) {
    /** @type {Record<string, unknown>} */
    const updates = {
        opaquePinRecord: body.registrationRecord, opaqueWrappedDEK: body.wrappedDEK, opaqueSuite: OPAQUE_SUITE,
        kdfMode: OPAQUE_V2, ssoEncryptionSetup: 1,
    };
    if (body.recoveryWrappedDEK && body.recoverySalt) {
        // The salt the recovery wrap opens with: /auth/sso-recovery reads it (encryptionUserDek.js).
        updates.recoveryWrappedDEK = body.recoveryWrappedDEK;
        updates.ssoRecoverySalt = body.recoverySalt;
    }
    if (move) updates.legacyRetiredAt = new Date();
    else if (hasKey) Object.assign(updates, { wrappedDEK: null, kekSalt: null });
    return updates;
}

/**
 * The refusal of a PIN registration, or null.
 * @param {Record<string, any>} existing @param {Record<string, any>} body @param {boolean} move @param {boolean} hasKey
 * @returns {{ status: number, body: Record<string, string> } | null}
 */
function pinRefusal(existing, body, move, hasKey) {
    if (hasKey && !move && body.confirmReplace !== true) {
        log.warn(`[OPAQUE] refused to replace the PIN-wrapped key of ${existing.id} without confirmReplace`);
        return { status: 409, body: {
            error: 'Encryption is already set up for this account. Replacing the key makes existing encrypted data unreadable. Retry with confirmReplace: true.',
            code: 'dek_already_exists',
        } };
    }
    if (!hasKey && !(body.recoveryWrappedDEK && body.recoverySalt)) {
        return { status: 400, body: { error: 'A first PIN brings its recovery wrap and salt.', code: 'recovery_wrap_required' } };
    }
    return null;
}

router.post('/v2/pin/register/finish', ensureReady, requireAuth, opaqueRegisterLimiter, pqSeal('opaque.pin.register.finish'), validate({ body: PinRegisterFinishBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const userId = sessionUserId(req);
    const existing = await userStore.getUser(userId);
    if (!existing) return res.status(404).json({ error: 'User not found' });

    const hasKey = !!(existing.wrappedDEK || existing.opaqueWrappedDEK);
    const move = !isOpaqueAccount(existing) && !!existing.ssoEncryptionSetup && !!existing.wrappedDEK && !!req.session.encryptionKey;
    const refusal = pinRefusal(existing, req.body, move, hasKey);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    // A PIN in place is replaced or moved only on a recent proof (the sign-in, or a PIN unlock).
    if (hasKey && !requireRecentAuth(req, res, `the PIN of ${userId}`)) return undefined;

    await userStore.updateUser(userId, pinUpdates(existing, req.body, move, hasKey));

    // A first PIN's new key goes to the session, from a sealed request only.
    const firstKey = !hasKey && !!req.body.sessionDek && isPqSealed(req);
    if (firstKey) req.session.encryptionKey = req.body.sessionDek;
    req.session.needsEncryptionSetup = false;
    req.session.needsEncryptionPin = false;
    req.session.opaqueMode = true;
    await afterKeyInSession(req.session, { freshKey: firstKey });
    log.info(`[OPAQUE] PIN ${move ? 'moved to OPAQUE v2' : 'registered'} for ${userId}`);

    return req.session.save((err) => {
        if (err) log.error('Session save error:', err);
        res.json({ success: true });
    });
});

router.post('/v2/pin/login/start', ensureReady, requireAuth, opaqueLoginLimiter, pqSeal('opaque.pin.login.start'), validate({ body: PinLoginStartBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const userId = sessionUserId(req);
    const user = await userStore.getUser(userId);
    if (!user || !isOpaqueAccount(user) || !user.opaquePinRecord) {
        // `legacy`: the PIN is checked by /auth/sso-encryption-unlock (and moved after).
        return res.json(user?.ssoEncryptionSetup && user?.wrappedDEK ? { legacy: true } : { needsSetup: true });
    }
    const { serverLoginState, loginResponse } = opaque.server.startLogin({
        serverSetup: getServerSetup(),
        userIdentifier: `${userId}:pin`,
        registrationRecord: user.opaquePinRecord,
        startLoginRequest: req.body.startLoginRequest,
    });
    const loginId = crypto.randomUUID();
    await setPendingLogin(loginId, { serverLoginState, username: userId, isPinLogin: true });
    return res.json({ loginResponse, loginId, wrappedDEK: readEnvelope(user.opaqueWrappedDEK) });
});

router.post('/v2/pin/login/finish', requireAuth, opaqueLoginLimiter, pqSeal('opaque.pin.login.finish'), validate({ body: LoginFinishBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const { loginId, finishLoginRequest, sealedDEK } = req.body;
    const pending = await getPendingLogin(loginId);
    // The pending unlock belongs to the session that started it.
    if (!pending || !pending.isPinLogin || pending.username !== req.session.user?.id) {
        return res.status(400).json({ error: 'Login session expired or invalid' });
    }
    await deletePendingLogin(loginId);

    /** @type {string | undefined} */
    let sessionKey;
    try {
        ({ sessionKey } = opaque.server.finishLogin({ finishLoginRequest, serverLoginState: pending.serverLoginState }));
    } catch (err) {
        log.warn('[OPAQUE] PIN unlock finish failed:', /** @type {Error} */ (err).message);
    }
    if (!sessionKey) return res.status(401).json({ error: 'Incorrect PIN' });

    req.session.needsEncryptionPin = false;
    req.session.needsEncryptionSetup = false;
    req.session.opaqueMode = true;
    // A PIN unlock is a proof of its own (auth/recentAuth.js).
    req.session.pinVerifiedAt = Date.now();
    const encryptionKey = sessionDekFrom(sealedDEK, sessionKey, loginId);
    if (encryptionKey) req.session.encryptionKey = encryptionKey;
    await afterKeyInSession(req.session);

    return req.session.save((err) => {
        if (err) log.error('Session save error:', err);
        res.json({ success: true });
    });
});

/** Which scheme the signed-in account is on (for the client's routing). */
router.get('/status', requireAuth, async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    const user = await userStore.getUser(req.session.user?.id);
    res.json({
        kdfMode: user?.kdfMode || 'legacy_argon2',
        hasOpaqueRecord: !!(user?.opaqueRecord || user?.opaquePinRecord),
        opaqueMode: req.session.opaqueMode || false,
    });
});

module.exports = router;
