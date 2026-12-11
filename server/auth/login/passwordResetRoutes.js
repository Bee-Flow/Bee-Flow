// @typecheck strict
/**
 * Login Routes — self-service password reset: the emailed one-time link and
 * the token-checked new-password write. Split out of auth/loginRoutes.js.
 */

const express = require('express');
const passwords = require('../passwordHash');
const crypto = require('crypto');
const log = require('../../telemetry/log');
const { bestEffort } = require('../../utils/bestEffort');
const router = express.Router();

const userStore = require('../../stores/userStore');
const { validatePasswordAsync } = require('../passwordPolicy');
const loginThrottle = require('../loginThrottle');
const {
    forgotPasswordIpLimiter, resetPasswordIpLimiter, forgotPasswordTargetLimiter,
} = require('../authRateLimits');
const { validate } = require('../../core/http/validate');
const { pqSeal } = require('../pqSeal/middleware.mts');
const { z } = require('../../utils/zod');
const { worded } = require('../../core/http/schemaParts');
const { keyMaterialForReset } = require('./passwordResetKey.mts');
const { isSsoAccount } = require('../secondFactorDuty.mts');

const EMAIL_TEXT = 'Enter the e-mail address of the account you want to reset.';
// The constant-200 contract below is unchanged: this only refuses a request
// that names NO address, which would otherwise be answered "success" while no mail
// was ever attempted — a typo of the key `email` left the user waiting on an
// e-mail nothing had been asked to send. The address FORMAT is deliberately
// not checked: whether a given string could be an account here is exactly the
// question this endpoint refuses to answer.
const ForgotBody = z.object({
    email: worded(EMAIL_TEXT).trim().min(1, EMAIL_TEXT).max(254, EMAIL_TEXT),
}).strict();

const TOKEN_TEXT = 'This reset link is invalid or has expired. Request a new one.';
const NEW_PASSWORD_TEXT = 'Choose a new password.';
const ResetBody = z.object({
    token: worded(TOKEN_TEXT).min(1, TOKEN_TEXT).max(512, TOKEN_TEXT),
    newPassword: worded(NEW_PASSWORD_TEXT).min(1, NEW_PASSWORD_TEXT),
}).strict();

// ── Self-service password reset ──────────────────────────────────────────
// Request a reset link. Always responds 200 (never reveals whether an email
// exists). The raw token only ever appears in the emailed link; the DB stores
// SHA-256(token) with a 1-hour expiry.
router.post('/forgot-password', forgotPasswordIpLimiter, forgotPasswordTargetLimiter, validate({ body: ForgotBody }), async (req, res) => {
    const respond = () => res.json({ success: true });
    try {
        const { email } = req.body;
        // Breadth: the per-address cap stops one mailbox being flooded, but says
        // nothing about one source walking a list of addresses. Applied before
        // any lookup and to every request alike, so it stays outside the
        // constant-response contract this endpoint depends on.
        const fan = await loginThrottle.recordFanOut(req, 'forgot', email);
        if (fan.delayMs > 0) await loginThrottle.sleep(fan.delayMs);

        const user = await userStore.getUserByEmail(email);
        // Only password accounts can reset (skip OAuth-only / SSO accounts and
        // accounts without an email on file). An account an identity provider
        // created never gets a link either, even with a password: that
        // password is set again only while signed in with the provider.
        if (!user || !user.email || !user.passwordHash || isSsoAccount(user)) return respond();

        const token = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
        await userStore.updateUser(user.id, {
            passwordResetTokenHash: tokenHash,
            passwordResetExpiresAt: expires,
        });

        const appPaths = require('../../utils/appPaths');
        // Point at the SPA login route, which reads `?reset=<token>` and shows the
        // "set new password" form (LoginPage.jsx). `/?reset=` lands on the marketing
        // homepage, which ignores the param, so recovery silently dead-ends.
        //
        // Built through appPaths like the verification and invite redirects,
        // not by hand: this link sits in mailboxes for an hour at a time, and
        // the hand-rolled version was the one /login shape appPaths.test.js
        // could not freeze. Output is byte-identical to what it replaces.
        const resetUrl = `${appPaths.clientHost()}${appPaths.legacyLoginPath(`reset=${token}`)}`;
        const { sendPasswordResetEmail } = require('../../utils/emailService');
        sendPasswordResetEmail({ email: user.email, displayName: user.displayName, resetUrl })
            .catch(e => log.warn('[Auth] reset email failed:', e.message));
        return respond();
    } catch (err) {
        log.error('[Auth] forgot-password error:', err.message);
        return respond();
    }
});

/**
 * Whether the reset link of this account may still be used: not expired (an
 * expiry that is absent or does not parse is an expired one), and not on an
 * account an identity provider created, whose password is set only while
 * signed in with that provider.
 * @param {{ password_reset_expires_at?: string | null, provider?: string | null }} user
 */
function resetTokenUsable(user) {
    const expiresAt = user.password_reset_expires_at ? new Date(user.password_reset_expires_at).getTime() : NaN;
    return expiresAt > Date.now() && !isSsoAccount(user);
}

// Complete a reset with a valid token + a new password.
router.post('/reset-password', resetPasswordIpLimiter, pqSeal('auth.reset-password'), validate({ body: ResetBody }), async (req, res) => {
    const { token, newPassword } = req.body;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await userStore.getUserByPasswordResetToken(tokenHash);
    if (!user || !resetTokenUsable(user)) return res.status(400).json({ error: TOKEN_TEXT });
    // Policy is applied AFTER the token is validated, so an anonymous caller
    // cannot use this endpoint as a free oracle for what the password rules
    // are — and, more usefully, so the rules can be applied with the account's
    // own username and role in hand.
    const policy = await validatePasswordAsync(newPassword, {
        username: user.username || user.id,
        email: user.email,
        role: user.role,
        orgRole: user.orgRole || user.org_role,
    });
    if (!policy.ok) return res.status(400).json({ error: policy.error, code: policy.code });
    const passwordHash = await passwords.hash(newPassword);
    // The account's encryption key follows the new password (passwordResetKey.mts):
    // on the managed tier the escrowed copy is wrapped under it, elsewhere the
    // old wrapping is dropped and the next sign-in makes a fresh key. Decided
    // before anything is written, so a refusal leaves the account as it was.
    const keyMaterial = await keyMaterialForReset(user, newPassword, resetKeyDeps());
    // The token is consumed by the same statement that writes the hash and the
    // key material: of two requests carrying this link, one resets the
    // password and the other is refused.
    if (!(await userStore.completePasswordReset(user.id, tokenHash, passwordHash, keyMaterial))) {
        return res.status(400).json({ error: TOKEN_TEXT });
    }
    // Whoever was signed in with the old password is signed out everywhere:
    // a reset is how a person takes an account back.
    try {
        const { bustSessionsForUser } = require('../sessionCache');
        await bustSessionsForUser(user.id);
    } catch (err) { bestEffort('passwordReset:bust-sessions', err); }
    // A completed reset proves the mailbox owner is back, so lift any
    // lockout the failed attempts that led them here had accumulated —
    // otherwise the recovery path dead-ends in a 429.
    try {
        await loginThrottle.clearIdentifier(user.id);
        if (user.username) await loginThrottle.clearIdentifier(user.username);
        if (user.email) await loginThrottle.clearIdentifier(user.email);
    } catch (err) { bestEffort('passwordReset:clear-lockout', err); }
    log.info(`[Auth] Password reset completed for user ${user.id}`);
    // `encryptionKeyReset`: the account starts a fresh encryption key at its
    // next sign-in, and what was encrypted under the old one stays closed. Said
    // here so the person is told, not discovered.
    return res.json(keyMaterial && !keyMaterial.contentKept ? { success: true, encryptionKeyReset: true } : { success: true });
});

/**
 * The real collaborators of keyMaterialForReset. Required here, at call time:
 * orgEscrow reaches the stores, and this router is loaded by the auth barrel.
 */
function resetKeyDeps() {
    const { resolvePolicy } = require('../../stores/encryptionPolicy');
    const { unwrapUserDek } = require('../orgEscrow');
    const { SALT_LENGTH, deriveKEK, wrapDEK, secureClear } = require('../encryptionPrimitives');
    return {
        resolvePolicy, unwrapEscrowedDek: unwrapUserDek, deriveKEK, wrapDEK, secureClear,
        randomBytes: crypto.randomBytes, saltLength: SALT_LENGTH,
    };
}

module.exports = router;
