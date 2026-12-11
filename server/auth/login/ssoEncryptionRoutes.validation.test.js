/**
 * What the SSO encryption-PIN routes accept, and what they say when they
 * refuse (auth/login/ssoEncryptionRoutes.js).
 *
 * The minimum-length gate was `!pin || pin.length < 6`, and `.length` is
 * `undefined` on anything that is not a string or an array — so the JSON TYPE
 * was enough to step over it. `pin: 5` passed both this check and
 * validateEncryptionPin() and died inside Argon2 as a 500 on the user's own
 * key setup; `pin: ["a","b","c","d","e","f"]` passed everything, and Buffer
 * coercion turns every non-numeric element into a zero byte, so two different
 * six-element arrays derive the SAME key. What this file pins:
 *
 *   - the 400 NAMES the field (`body.pin`), not just "invalid request";
 *   - the message is a sentence;
 *   - a PIN is never trimmed — the bytes the user typed are the bytes that
 *     have to unwrap the key tomorrow;
 *   - encryption is never reached, so a refused request re-wraps nothing.
 *
 * Run: cd server && node --test --test-force-exit auth/login/ssoEncryptionRoutes.validation.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// Every store and side-effect call lands in `touched`. A refused request must
// leave it empty.
const touched = [];
let hasPin = false; // whether the account already holds an SSO PIN
let unlockAnswer = () => ({ dek: Buffer.alloc(32) }); // what unlocking with a PIN answers

const MOCKS = {
    '../encryption': {
        setupSSOUserDEK: async (userId, p) => { touched.push({ what: 'setupSSOUserDEK', args: [userId, p] }); return { dek: Buffer.alloc(32), recoveryKey: 'RK' }; },
        unlockSSOUserDEK: async (userId, p) => { touched.push({ what: 'unlockSSOUserDEK', args: [userId, p] }); return unlockAnswer(); },
        unlockWithRecoveryKey: async (userId, k) => { touched.push({ what: 'unlockWithRecoveryKey', args: [userId, k] }); return Buffer.alloc(32); },
        secureClear() {},
        hasSSOUserPin: async () => hasPin,
    },
    '../../telemetry/log': { info() {}, warn() {}, error() {}, debug() {} },
    // The account as these routes read it: a legacy PIN account (not on OPAQUE v2).
    '../../stores/userStore': {
        getUser: async (id) => ({ id, kdfMode: 'legacy_argon2', ssoEncryptionSetup: hasPin ? 1 : 0, wrappedDEK: hasPin ? { v: 1 } : null }),
        updateUser: async (id, patch) => { touched.push({ what: 'updateUser', args: [id, patch] }); return true; },
    },
};

const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:sso-encryption-validation:${request}`;
    MOCK_IDS[request] = mockId;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (parent && /login[\\/]ssoEncryptionRoutes\.js$/.test(parent.filename)
        && Object.prototype.hasOwnProperty.call(MOCK_IDS, request)) {
        return MOCK_IDS[request];
    }
    return originalResolve.call(this, request, parent, ...rest);
};

const router = require('./ssoEncryptionRoutes');
test.after(() => { Module._resolveFilename = originalResolve; });

const { dispatcher } = require('../../testUtils/routeHarness');

const dispatch = dispatcher(router, { session: () => ({ isAuthenticated: true, user: { id: 'u1' }, save(cb) { cb(); } }) });

test.beforeEach(() => { touched.length = 0; hasPin = false; unlockAnswer = () => ({ dek: Buffer.alloc(32) }); });

/** Assert: refused with 400, the named field is in `details`, nothing touched. */
async function refuses(request, field) {
    const res = await dispatch(request);
    const what = `${request.method} ${request.url} ${JSON.stringify(request.body)}`;
    assert.strictEqual(res.statusCode, 400, what);
    assert.strictEqual(res.body.code, 'invalid_request', what);
    assert.ok(res.body.details.some((d) => d.path === field),
        `the 400 must name ${field}; it said ${JSON.stringify(res.body.details)}`);
    assert.deepStrictEqual(touched, [], 'a refused request must not reach the store');
}

test('a numeric PIN no longer steps over the six-character minimum', async () => {
    // `(5).length` is undefined and `undefined < 6` is false, so this used to
    // reach Argon2 and surface as a 500 on the user's own key setup.
    await refuses({ method: 'POST', url: '/sso-encryption-setup', body: { pin: 5 } }, 'body.pin');
});

test('an array PIN is refused instead of collapsing to six zero bytes', async () => {
    await refuses({ method: 'POST', url: '/sso-encryption-setup', body: { pin: ['a', 'b', 'c', 'd', 'e', 'f'] } }, 'body.pin');
});

test('a short PIN is refused in words, not with "Required"', async () => {
    const res = await dispatch({ method: 'POST', url: '/sso-encryption-setup', body: { pin: '12345' } });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, 'Encryption PIN must be at least 6 characters');
    assert.deepStrictEqual(touched, []);
});

test('a PIN reaches key derivation exactly as it was typed', async () => {
    const res = await dispatch({ method: 'POST', url: '/sso-encryption-setup', body: { pin: ' 123456 ' } });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(touched.find((t) => t.what === 'setupSSOUserDEK').args[1], ' 123456 ');
});

test('unlock still accepts a PIN shorter than the minimum set today', async () => {
    // An account set up before the rule holds one; refusing it here would lock
    // its owner out of the very screen that lets them change it.
    const res = await dispatch({ method: 'POST', url: '/sso-encryption-unlock', body: { pin: '1234' } });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(touched.some((t) => t.what === 'unlockSSOUserDEK'));
});

test('a PIN change with a weak new PIN is refused by name', async () => {
    await refuses({ method: 'POST', url: '/sso-change-pin', body: { oldPin: 'old-one', newPin: 'abc' } }, 'body.newPin');
});

test('a recovery with a misspelled key is refused rather than read as absent', async () => {
    await refuses({ method: 'POST', url: '/sso-recovery', body: { recoveryKey: 'RK', newPINN: 'abcdef' } }, 'body');
});

// ═══ Replacing an existing PIN takes a recent sign-in ═══════════════

const KEY = Buffer.alloc(32).toString('base64');
/** @param {number} signedInAgo ms since the sign-in */
const unlockedSession = (signedInAgo) => ({
    isAuthenticated: true, user: { id: 'u1' }, encryptionKey: KEY,
    authenticatedAt: Date.now() - signedInAgo, save(/** @type {Function} */ cb) { cb(); },
});

test('replacing an existing PIN without a recent sign-in is refused and re-wraps nothing', async () => {
    hasPin = true;
    const res = await dispatch({ method: 'POST', url: '/sso-encryption-setup', body: { pin: 'abcdef12' }, session: unlockedSession(11 * 60 * 1000) });
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body.code, 'reauth_required');
    assert.deepStrictEqual(touched, []);
});

test('replacing an existing PIN right after a sign-in goes through', async () => {
    hasPin = true;
    const res = await dispatch({ method: 'POST', url: '/sso-encryption-setup', body: { pin: 'abcdef12' }, session: unlockedSession(60 * 1000) });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(touched.some((t) => t.what === 'setupSSOUserDEK'));
});

test('a first-time setup (legacy key in the session, no PIN yet) needs no recent sign-in', async () => {
    const res = await dispatch({ method: 'POST', url: '/sso-encryption-setup', body: { pin: 'abcdef12' }, session: unlockedSession(60 * 60 * 1000) });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(touched.some((t) => t.what === 'setupSSOUserDEK'));
});

// ═══ Who may ask, and what a wrong PIN gets ═════════════════════════

test('a session that is not signed in, or has no user, is refused on every PIN route before any key is touched', async () => {
    const requests = [
        { method: 'POST', url: '/sso-encryption-setup', body: { pin: 'abcdef12' } },
        { method: 'POST', url: '/sso-encryption-unlock', body: { pin: 'abcdef12' } },
        { method: 'POST', url: '/sso-change-pin', body: { oldPin: 'old-one', newPin: 'abcdef12' } },
    ];
    for (const request of requests) {
        for (const session of [{ isAuthenticated: false, user: { id: 'u1' } }, { isAuthenticated: true, user: null }]) {
            const res = await dispatch({ ...request, session });
            assert.strictEqual(res.statusCode, 401, `${request.url} ${JSON.stringify(session)}`);
            assert.deepStrictEqual(res.body, { error: 'Not authenticated' });
        }
    }
    assert.deepStrictEqual(touched, []);
});

test('unlocking with a wrong PIN is a 401 and leaves the session without a key', async () => {
    unlockAnswer = () => ({ wrongPin: true });
    const session = { isAuthenticated: true, user: { id: 'u1' }, needsEncryptionPin: true, save(cb) { cb(); } };
    const res = await dispatch({ method: 'POST', url: '/sso-encryption-unlock', body: { pin: 'not-the-pin' }, session });
    assert.strictEqual(res.statusCode, 401);
    assert.deepStrictEqual(res.body, { error: 'Incorrect PIN' });
    assert.strictEqual(session.encryptionKey, undefined);
    assert.strictEqual(session.needsEncryptionPin, true);
});

test('unlocking an account that has no PIN yet says so instead of failing', async () => {
    unlockAnswer = () => ({ needsSetup: true });
    const res = await dispatch({ method: 'POST', url: '/sso-encryption-unlock', body: { pin: 'abcdef12' } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body, { needsSetup: true });
});

test('changing the PIN with a wrong current PIN is a 401 and re-wraps nothing; without a PIN set it is a 400', async () => {
    unlockAnswer = () => ({ wrongPin: true });
    const wrong = await dispatch({ method: 'POST', url: '/sso-change-pin', body: { oldPin: 'not-the-pin', newPin: 'abcdef12' } });
    assert.strictEqual(wrong.statusCode, 401);
    assert.deepStrictEqual(wrong.body, { error: 'Current PIN is incorrect' });

    unlockAnswer = () => ({ needsSetup: true });
    const unset = await dispatch({ method: 'POST', url: '/sso-change-pin', body: { oldPin: 'anything', newPin: 'abcdef12' } });
    assert.strictEqual(unset.statusCode, 400);
    assert.ok(!touched.some((t) => t.what === 'setupSSOUserDEK'), 'no key was re-wrapped');
});

test('changing the PIN with the right current PIN re-wraps the key under the new one', async () => {
    const res = await dispatch({ method: 'POST', url: '/sso-change-pin', body: { oldPin: 'old-one', newPin: 'abcdef12' } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(touched.map((t) => t.what), ['unlockSSOUserDEK', 'setupSSOUserDEK']);
    assert.strictEqual(touched[1].args[1], 'abcdef12');
});
