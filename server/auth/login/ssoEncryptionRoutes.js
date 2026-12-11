// @typecheck strict
/**
 * Login Routes — the SSO user's encryption PIN: first-time setup, unlock,
 * PIN change and recovery-key rescue of the DEK. Split out of
 * auth/loginRoutes.js.
 */

const express = require('express');
const log = require('../../telemetry/log');
const router = express.Router();

const { setupSSOUserDEK, unlockSSOUserDEK, unlockWithRecoveryKey, secureClear, hasSSOUserPin } = require('../encryption');
const { requireRecentAuth } = require('../recentAuth');
const { validate } = require('../../core/http/validate');
const { pqSeal } = require('../pqSeal/middleware.mts');
const { z } = require('../../utils/zod');
const { worded } = require('../../core/http/schemaParts');
const userStore = require('../../stores/userStore');
const {
    isOpaqueAccount, needsOpaquePinClient, pinMigrationOffer, afterKeyInSession, noteLegacyLogin,
    PIN_BACK_TO_LEGACY, CLIENT_UPDATE_REQUIRED,
} = require('../opaqueAccount.mts');

/**
 * An account on OPAQUE whose PIN only the OPAQUE routes can open answers an old client 426.
 * True when answered.
 * @param {import('express').Response} res @param {Record<string, any> | null} account
 */
function refusedForOpaquePin(res, account) {
    if (!needsOpaquePinClient(account)) return false;
    res.status(CLIENT_UPDATE_REQUIRED.status).json(CLIENT_UPDATE_REQUIRED.body);
    return true;
}

const MIN_PIN = 6;
const PIN_TEXT = `Encryption PIN must be at least ${MIN_PIN} characters`;
const NEW_PIN_TEXT = `New PIN must be at least ${MIN_PIN} characters`;
const RECOVERY_TEXT = 'Enter your recovery key.';

/**
 * The PIN must be a STRING before its length means anything.
 *
 * Every gate here was `!pin || pin.length < 6`, and `.length` is `undefined`
 * on anything that is not a string or array — so a JSON number sailed through
 * both this check and validateEncryptionPin() in encryption.js. `pin: 5`
 * reached Argon2 (which refuses a number, so it surfaced as a 500 on the
 * user's own key setup); `pin: ["a","b","c","d","e","f"]` passed the length
 * check AND Argon2, where Buffer.from() coerces each element to a number and
 * every non-numeric one becomes a zero byte — so distinct six-element arrays
 * derive the SAME key. On the DEK that wraps everything this product stores,
 * a length gate that can be stepped over by changing the JSON type is not a
 * length gate.
 *
 * A PIN is never trimmed: the user typed it, and the bytes they typed are the
 * ones that have to unwrap the key again tomorrow.
 * @param {string} message
 */
const pin = (message) => worded(message).min(MIN_PIN, message);

const SetupBody = z.object({ pin: pin(PIN_TEXT) }).strict();
// Unlock deliberately does NOT enforce the minimum: an account set up before
// the rule can still hold a shorter PIN, and refusing it here would lock its
// owner out of their own data instead of letting them in to change it.
const UnlockBody = z.object({ pin: worded('PIN is required').min(1, 'PIN is required') }).strict();
const ChangePinBody = z.object({
    oldPin: worded('Both old and new PIN are required').min(1, 'Both old and new PIN are required'),
    newPin: pin(NEW_PIN_TEXT),
}).strict();
const RecoveryBody = z.object({
    recoveryKey: worded(RECOVERY_TEXT).trim().min(1, RECOVERY_TEXT).max(512, RECOVERY_TEXT),
    newPin: pin(NEW_PIN_TEXT),
}).strict();

// SSO Encryption PIN Setup — first-time SSO user sets their encryption PIN
router.post('/sso-encryption-setup', pqSeal('auth.sso-encryption-setup'), validate({ body: SetupBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    if (!req.session.isAuthenticated || !req.session.user) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    const { pin } = req.body;
    const userId = req.session.user.id;
    if (refusedForOpaquePin(res, await userStore.getUser(userId))) return;

    // Replacing a PIN that is already set takes a recent proof, as replacing
    // an OPAQUE credential does. A first-time setup needs none.
    if (req.session.encryptionKey && await hasSSOUserPin(userId)
        && !requireRecentAuth(req, res, `the SSO PIN of ${userId}`)) return;

    // Check if session already has a legacy DEK (from master-key unlock)
    /** @type {Buffer<ArrayBuffer> | null} */
    let existingDEK = null;
    if (req.session.encryptionKey) {
        existingDEK = Buffer.from(req.session.encryptionKey, 'base64');
        log.info(`[Auth] SSO migration: re-wrapping existing DEK for user ${userId} with new PIN`);
    } else {
        log.info(`[Auth] SSO setup: creating new DEK for user ${userId}`);
    }

    const { dek, recoveryKey } = await setupSSOUserDEK(userId, pin, existingDEK);
    req.session.encryptionKey = dek.toString('base64');
    req.session.needsEncryptionSetup = false;
    req.session.needsEncryptionPin = false;
    secureClear(dek);
    if (existingDEK) secureClear(existingDEK);

    log.info(`[Auth] SSO encryption setup complete for user ${userId} (migration: ${!!existingDEK})`);
    await afterKeyInSession(req.session, { freshKey: !existingDEK });

    req.session.save((err) => {
        if (err) log.error('Session save error:', err);
        res.json({ success: true, recoveryKey });
    });
});

// SSO Encryption PIN Unlock — returning SSO user enters their PIN
router.post('/sso-encryption-unlock', pqSeal('auth.sso-encryption-unlock'), validate({ body: UnlockBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    if (!req.session.isAuthenticated || !req.session.user) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    const { pin } = req.body;
    const account = await userStore.getUser(req.session.user.id);
    if (refusedForOpaquePin(res, account)) return;
    const result = await unlockSSOUserDEK(req.session.user.id, pin);
    if (result.needsSetup) {
        return res.json({ needsSetup: true });
    }
    if (result.wrongPin) {
        return res.status(401).json({ error: 'Incorrect PIN' });
    }
    if (!result.dek) throw new Error('SSO unlock answered without a key');
    req.session.encryptionKey = result.dek.toString('base64');
    req.session.needsEncryptionPin = false;
    req.session.needsEncryptionSetup = false;
    // A PIN unlock is a proof of its own (auth/recentAuth.js): the move below needs one.
    req.session.pinVerifiedAt = Date.now();
    secureClear(result.dek);
    log.info(`[Auth] SSO encryption unlocked for user ${req.session.user.id}`);
    await afterKeyInSession(req.session);
    // The PIN went to the server: count it, and offer the move to OPAQUE (auth/opaqueAccount.mts).
    if (!isOpaqueAccount(account)) noteLegacyLogin('pin');
    const offer = pinMigrationOffer(req, account, req.session.encryptionKey || null);
    req.session.save((err) => {
        if (err) log.error('Session save error:', err);
        res.json(offer ? { success: true, opaqueMigration: offer } : { success: true });
    });
});

// SSO Encryption PIN Change — re-wrap DEK with new PIN
router.post('/sso-change-pin', pqSeal('auth.sso-change-pin'), validate({ body: ChangePinBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    if (!req.session.isAuthenticated || !req.session.user) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    const { oldPin, newPin } = req.body;
    const userId = req.session.user.id;
    const account = await userStore.getUser(userId);
    if (refusedForOpaquePin(res, account)) return;

    // Unlock DEK with old PIN
    const unlockResult = await unlockSSOUserDEK(userId, oldPin);
    if (unlockResult.wrongPin) {
        return res.status(401).json({ error: 'Current PIN is incorrect' });
    }
    if (unlockResult.needsSetup) {
        return res.status(400).json({ error: 'Encryption not set up yet' });
    }

    if (!unlockResult.dek) throw new Error('SSO unlock answered without a key');

    // Re-wrap DEK with new PIN
    log.info(`[Auth] SSO PIN change: re-wrapping DEK for user ${userId}`);
    const { dek, recoveryKey } = await setupSSOUserDEK(userId, newPin, unlockResult.dek);
    secureClear(unlockResult.dek);
    // The new PIN has no OPAQUE record: the old one must not outlive it. The next unlock moves it again.
    if (isOpaqueAccount(account)) await userStore.updateUser(userId, { ...PIN_BACK_TO_LEGACY });

    // Update session with new key
    req.session.encryptionKey = dek.toString('base64');
    secureClear(dek);

    log.info(`[Auth] SSO PIN change complete for user ${userId}`);
    req.session.save((err) => {
        if (err) log.error('Session save error:', err);
        res.json({ success: true, recoveryKey });
    });
});

// SSO Recovery — unlock with recovery key and set new PIN
router.post('/sso-recovery', pqSeal('auth.sso-recovery'), validate({ body: RecoveryBody }), async (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) => {
    if (!req.session.isAuthenticated || !req.session.user) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    const { recoveryKey, newPin } = req.body;
    const userId = req.session.user.id;
    const account = await userStore.getUser(userId);

    // Unlock DEK with recovery key
    const dek = await unlockWithRecoveryKey(userId, recoveryKey);
    if (!dek) {
        return res.status(401).json({ error: 'Invalid recovery key' });
    }

    // Re-wrap DEK with new PIN
    log.info(`[Auth] SSO recovery: re-wrapping DEK for user ${userId}`);
    const result = await setupSSOUserDEK(userId, newPin, dek);
    secureClear(dek);
    // The new PIN is wrapped the old way, with a new recovery key: the account leaves OPAQUE and
    // its next unlock moves it again (auth/opaqueAccount.mts).
    if (isOpaqueAccount(account)) await userStore.updateUser(userId, { ...PIN_BACK_TO_LEGACY });

    // Update session with new key
    req.session.encryptionKey = result.dek.toString('base64');
    req.session.needsEncryptionSetup = false;
    req.session.needsEncryptionPin = false;
    secureClear(result.dek);
    await afterKeyInSession(req.session);

    log.info(`[Auth] SSO recovery complete for user ${userId}`);
    req.session.save((err) => {
        if (err) log.error('Session save error:', err);
        res.json({ success: true, recoveryKey: result.recoveryKey });
    });
});

module.exports = router;
