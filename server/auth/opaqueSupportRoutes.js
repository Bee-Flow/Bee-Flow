// @typecheck
/**
 * The support of the OPAQUE v2 routes (./opaqueRoutes.js): the pending sign-ins between the start
 * and the finish step, the stand-ins for accounts that do not exist, and the request bodies.
 */

const { getRedis } = require('../db');
const { z, typeError } = require('../utils/zod');
const { worded, orEmpty } = require('../core/http/schemaParts');
const { fakeDigest, fakeIdentifier } = require('./opaqueServerSetup.mts');

// ── Pending sign-ins: Redis, or this process when there is no Redis ─────────────────────────────

const _pendingFallback = new Map();

const PENDING_TTL = 120; // seconds

/** @param {string} key */
async function getPendingLogin(key) {
    const r = getRedis();
    if (r) {
        const val = await r.get(`bf:opaque:${key}`);
        return val ? JSON.parse(val) : null;
    }
    const entry = _pendingFallback.get(key);
    if (entry && Date.now() - entry.created > PENDING_TTL * 1000) {
        _pendingFallback.delete(key);
        return null;
    }
    return entry || null;
}

/** @param {string} key @param {Record<string, unknown>} data */
async function setPendingLogin(key, data) {
    const r = getRedis();
    if (r) {
        await r.set(`bf:opaque:${key}`, JSON.stringify(data), 'EX', PENDING_TTL);
    } else {
        _pendingFallback.set(key, { ...data, created: Date.now() });
    }
}

/** @param {string} key */
async function deletePendingLogin(key) {
    const r = getRedis();
    if (r) {
        await r.del(`bf:opaque:${key}`);
    } else {
        _pendingFallback.delete(key);
    }
}

/**
 * One sign-in attempt, counted once. A client that tries OPAQUE and then the password route (or
 * the other way round) sends the same `loginAttemptId` to both; whichever counts the failure first
 * marks it, and the other leaves the counter alone for that identifier. An id marks only the
 * identifier it was first used with.
 * @param {string | undefined} attemptId
 * @param {string} identifier
 * @returns {Promise<boolean>} true when this attempt was already counted
 */
async function attemptAlreadyCounted(attemptId, identifier) {
    if (!attemptId) return false;
    const seen = await getPendingLogin(`attempt:${attemptId}`);
    return !!seen && seen.identifier === identifier;
}

/** @param {string | undefined} attemptId @param {string} identifier */
async function markAttemptCounted(attemptId, identifier) {
    if (!attemptId) return;
    const seen = await getPendingLogin(`attempt:${attemptId}`);
    if (!seen) await setPendingLogin(`attempt:${attemptId}`, { identifier });
}

// ── Stand-ins for accounts that do not exist ────────────────────────────────────────────────────
//
// An unknown identifier is answered as a real account is: a login response from the library's
// own dummy record (`registrationRecord: null`, built from the server setup's fake key pair),
// under an OPAQUE identifier and with a wrapped DEK that are HMACs of the name under a key derived
// from the setup (auth/opaqueServerSetup.mts). The same name gets the same identifier and the same
// envelope on every replica and after every restart, as a real account does; the client cannot
// open either, so it fails where a wrong password fails.

/**
 * @param {string} identifier the name as typed
 * @returns {{ v: 2, iv: string, authTag: string, data: string }}
 */
function fakeWrappedDEK(identifier) {
    const bytes = fakeDigest('dek', identifier);
    const more = fakeDigest('dek-data', identifier);
    return {
        v: 2,
        iv: bytes.subarray(0, 12).toString('hex'),
        authTag: bytes.subarray(12, 28).toString('hex'),
        data: more.subarray(0, 32).toString('hex'),
    };
}

/**
 * Read an envelope column off a user row: the stores parse JSON columns already, older rows may
 * still hold a string.
 * @param {unknown} value
 * @returns {Record<string, unknown> | null}
 */
function readEnvelope(value) {
    if (!value) return null;
    if (typeof value === 'object') return /** @type {Record<string, unknown>} */ (value);
    if (typeof value !== 'string') return null;
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
        return null;
    }
}

// ── Request bodies ──────────────────────────────────────────────────────────────────────────────
//
// The protocol messages are library blobs: the schema pins type, presence and size and leaves the
// contents to the library. A key envelope is the shared format (shared/opaqueKeys): version 2,
// three hex fields.

/** @param {string} name */
const blob = (name) => worded(`${name} must be text.`).min(1, `${name} required`).max(8192, `That ${name} is too long.`);

/** @param {string} name @param {number} max */
const hexText = (name, max) => worded(`${name} must be hex text.`).min(2, `${name} required`).max(max, `That ${name} is too long.`);

/** @param {string} name */
const keyEnvelope = (name) => z.object({
    v: z.literal(2, { error: typeError({ invalid: `${name} must be a version 2 key envelope.` }) }),
    iv: hexText(`${name}.iv`, 64),
    authTag: hexText(`${name}.authTag`, 64),
    data: hexText(`${name}.data`, 256),
}, { error: typeError({ invalid: `${name} must be a key envelope.` }) }).strict();

const ATTEMPT_TEXT = 'loginAttemptId must be a short id.';
/** One sign-in attempt across the OPAQUE and the password route (attemptAlreadyCounted). */
const loginAttemptId = worded(ATTEMPT_TEXT).min(8, ATTEMPT_TEXT).max(64, ATTEMPT_TEXT).optional();

const RegisterStartBody = z.object({
    registrationRequest: blob('registrationRequest'),
}).strict();

// The account and what it becomes come from the session and the account's state: a legacy
// account moves to OPAQUE (same password, same DEK), an OPAQUE account changes its password.
const RegisterFinishBody = z.object({
    registrationRecord: blob('registrationRecord'),
    // The DEK under the new export key; null for an account without a key.
    wrappedDEK: keyEnvelope('wrappedDEK').nullable(),
}).strict();

const LOGIN_START_TEXT = 'username and startLoginRequest required';

const LoginStartBody = z.object({
    username: worded(LOGIN_START_TEXT).min(1, LOGIN_START_TEXT).max(200, LOGIN_START_TEXT),
    startLoginRequest: blob('startLoginRequest'),
    loginAttemptId,
}).strict();

const LOGIN_FINISH_TEXT = 'loginId and finishLoginRequest required';

const LoginFinishBody = z.object({
    loginId: worded(LOGIN_FINISH_TEXT).min(1, LOGIN_FINISH_TEXT).max(200, LOGIN_FINISH_TEXT),
    finishLoginRequest: blob('finishLoginRequest'),
    // The DEK for the server's session, under the session-key layer (shared/opaqueKeys
    // sealDekForSession); null when the account has no key.
    sealedDEK: keyEnvelope('sealedDEK').nullable().optional(),
    // A proof of the current password inside a signed-in session (before a password change):
    // marks the session as proven and starts no new one (auth/opaqueRoutes.js).
    reauth: z.boolean().optional(),
}).strict();

const PinRegisterFinishBody = z.object({
    registrationRecord: blob('registrationRecord'),
    wrappedDEK: keyEnvelope('wrappedDEK'),
    // A first set-up brings the recovery wrap and its salt; a move or a PIN change keeps the one
    // the account has.
    recoveryWrappedDEK: keyEnvelope('recoveryWrappedDEK').optional(),
    recoverySalt: hexText('recoverySalt', 64).optional(),
    // A first set-up's new DEK for the server's session (base64). Read only from a sealed request.
    sessionDek: worded('sessionDek must be text.').min(40, 'sessionDek required').max(64, 'That sessionDek is too long.').optional(),
    confirmReplace: z.boolean({ error: typeError({ invalid: 'confirmReplace must be true or false.' }) }).optional(),
}).strict();

const PinLoginStartBody = z.object({
    startLoginRequest: blob('startLoginRequest'),
}).strict();

/**
 * A first-version route takes whatever an old app sends: every body, and none, gets the same 410,
 * so the answer tells the app to update instead of a 400 about keys it cannot change.
 */
const RetiredV1Body = orEmpty(z.object({}).passthrough());

module.exports = {
    _pendingFallback, PENDING_TTL, getPendingLogin, setPendingLogin, deletePendingLogin,
    attemptAlreadyCounted, markAttemptCounted, fakeIdentifier, fakeWrappedDEK, readEnvelope,
    RegisterStartBody, RegisterFinishBody, LoginStartBody, LoginFinishBody, PinRegisterFinishBody, PinLoginStartBody, RetiredV1Body,
};
