// @typecheck strict
/**
 * The tail of an OPAQUE login: the session, once every factor has passed.
 * Called by /opaque/login/finish directly when the account has no second
 * factor, and by completePendingLogin (pendingMfa.js) after one.
 *
 * Unlike finalizeLogin there is no DEK to derive here: the client unwrapped
 * it with a key from the OPAQUE export key and handed it over inside the
 * sealed finish request, under a layer keyed by the protocol's session key
 * (shared/opaqueKeys). What arrives is the opened value or null.
 */

const log = require('../../telemetry/log');
// Called through the module object, so a test can swap it (testUtils/swaps).
const sessionEstablishment = require('../establishSession');
const { isLoginBlockedAccount, isHeldForApproval, REFUSAL } = require('../accountStatusGate');
const { enrolmentAnswer } = require('../secondFactorDuty.mts');
const { afterKeyInSession } = require('../opaqueAccount.mts');

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{ user: Record<string, any>, encryptionKey?: string | null, sessionExtra?: Record<string, unknown>, response?: Record<string, unknown> }} args
 */
async function finalizeOpaqueLogin(req, res, { user, encryptionKey = null, sessionExtra = {}, response = {} }) {
    // The account-status gate, asked here as well as at the protocol step:
    // the second-factor completion arrives minutes later with a freshly read
    // row, and an account suspended in between must not get its session.
    if (isLoginBlockedAccount(user)) {
        return res.status(REFUSAL.status).json(REFUSAL.body);
    }
    const sessionUser = {
        id: user.id,
        displayName: user.displayName,
        role: user.role || 'user',
        avatar: user.avatar || null,
        avatarType: user.avatarType || null,
    };
    // An account awaiting approval gets the flag the client's waiting screen
    // reads, as on the password path (requireAuth holds it either way).
    const held = isHeldForApproval(user);
    try {
        // H11: rotate the session id on establishment (session fixation).
        await sessionEstablishment.establishSession(req, {
            user: sessionUser,
            isAdmin: user.role === 'admin',
            extra: {
                opaqueMode: true,
                ...(encryptionKey !== null ? { encryptionKey } : {}),
                ...sessionExtra,
                ...(held ? { pendingApproval: true } : {}),
            },
            audit: { method: 'opaque', organizationId: user.organizationId || null },
        });
    } catch (err) {
        log.error('Session save error:', err);
    }
    // The user's KEM key and the grants that waited for it, best effort (opaqueAccount.mts).
    await afterKeyInSession(req.session);
    return res.json({ success: true, user: sessionUser, ...response, ...(held ? { pendingApproval: true } : {}), ...enrolmentAnswer(req.session) });
}

module.exports = { finalizeOpaqueLogin };
