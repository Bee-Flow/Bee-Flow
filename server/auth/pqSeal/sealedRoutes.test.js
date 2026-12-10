// @typecheck
/**
 * Every route of shared/pqSeal/routes.mjs outside /auth/opaque carries the seal, under its own
 * route id and in front of whatever reads the body. Against the real routers (the /auth router
 * and the two /auth/mfa routers, mounted as index.js mounts them) with a recording database:
 *
 *   - a sealed request gets the answer the same request gets unsealed, and that answer crosses
 *     sealed (an answer only opens under the route id it was sealed for, so this is also the
 *     proof that the id on the route is the one in the list);
 *   - an unsealed request is accepted while the crypto transition window is open, and counted
 *     once under `<route id>|<client>|<client version>`;
 *   - after the window an unsealed request is refused with 426 `client_update_required`, and a
 *     sealed one is answered as before.
 *
 * The bodies here are refused by each route for a reason of its own (an unknown field), so no
 * handler does any work; journeys/sealedRoutes.journey.test.js runs the routes for real.
 *
 * Run: node --require ./testUtils/registerFeatures.js --test auth/pqSeal/sealedRoutes.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
// The per-address budget is not the subject here; the per-e-mail one is (see the signup test).
process.env.AUTH_SIGNUP_IP_MAX = '1000';

const { test, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const h = require('../../testUtils/routeHarness');
const kit = require('./sealedRoutes.testkit');
const { PQ_SEAL_ROUTES, PQ_SEAL_ROUTE_IDS } = require('../../shared/pqSeal/index.mjs');

h.recordDb();
h.openGates();
const root = express.Router();
root.use('/auth', require('../router'));
root.use('/auth/mfa', require('../mfaRoutes'));
root.use('/auth/mfa', require('../securityKeys').managementRouter);
const api = h.serve('/', root, { user: null });
after(api.close);

const MEMBER = { id: 'u1', organizationId: 'org1', role: 'user', email: 'u1@example.test' };

/**
 * How each sealed route is called here: its URL, and the session it needs to get past a gate
 * that stands in front of the seal. /auth/opaque is not in this list (auth/opaqueRoutes.js).
 * @type {Record<string, { url: string, user?: typeof MEMBER }>}
 */
const CALLS = {
    'auth.admin-login': { url: '/auth/admin-login' },
    'auth.signup': { url: '/auth/signup' },
    'auth.setup': { url: '/auth/setup' },
    'auth.change-password': { url: '/auth/change-password', user: MEMBER },
    'auth.reset-password': { url: '/auth/reset-password' },
    'auth.password-signin': { url: '/auth/password-signin', user: MEMBER },
    'auth.sso-encryption-setup': { url: '/auth/sso-encryption-setup', user: MEMBER },
    'auth.sso-encryption-unlock': { url: '/auth/sso-encryption-unlock', user: MEMBER },
    'auth.sso-change-pin': { url: '/auth/sso-change-pin', user: MEMBER },
    'auth.sso-recovery': { url: '/auth/sso-recovery', user: MEMBER },
    'auth.mfa-verify-login': { url: '/auth/mfa/verify-login' },
    'auth.mfa-security-key-verify-login': { url: '/auth/mfa/security-key/verify-login' },
    'auth.mfa-setup': { url: '/auth/mfa/setup', user: MEMBER },
    'auth.mfa-enable': { url: '/auth/mfa/enable', user: MEMBER },
    'auth.mfa-recovery-codes': { url: '/auth/mfa/recovery-codes/regenerate', user: MEMBER },
    'auth.security-key-register': { url: '/auth/mfa/security-keys/registration/verify', user: MEMBER },
    'auth.user-create': { url: '/auth/users', user: MEMBER },
    'auth.user-update': { url: '/auth/users/u2', user: MEMBER },
    'auth.save-app-password': { url: '/auth/save-app-password', user: MEMBER },
};

/** A body no route here accepts, and none reads a secret from. */
const REFUSED_BODY = { notAFieldOfThisRoute: true };

/** @type {Awaited<ReturnType<typeof kit.memoryWindow>>} */
let win;
/** @type {ReturnType<typeof kit.sealClock>} */
let seal;

beforeEach(async () => {
    delete process.env.CRYPTO_FALLBACK_DAYS;
    win = await kit.memoryWindow();
    seal = kit.sealClock({ key: true });
    await win.start();
});

afterEach(async () => {
    seal.restore();
    await win.close();
});

/** api.call as `user`, in the shape the kit calls a server. @param {typeof MEMBER | undefined} user @returns {import('./sealedRoutes.testkit').Call} */
const callAs = (user) => (method, url, opts) => api.call(method, url, { ...opts, user: user ?? null });

/** One sealed request to a route of the list. @param {string} id @param {unknown} body */
function sealedCall(id, body) {
    const { url, user } = CALLS[id];
    if (!seal.pair) throw new Error('no fixed key');
    return kit.rawSealed({ call: callAs(user), pair: seal.pair, now: seal.clock.now, routeId: id, method: PQ_SEAL_ROUTES[id].method, url, body });
}

test('the list of calls is the list of sealed routes outside /auth/opaque, each on the path the list names', () => {
    const outsideOpaque = PQ_SEAL_ROUTE_IDS.filter((id) => !id.startsWith('opaque.'));
    assert.deepEqual(Object.keys(CALLS).sort(), [...outsideOpaque].sort());
    for (const id of outsideOpaque) {
        const pattern = PQ_SEAL_ROUTES[id].path.split('/');
        const called = CALLS[id].url.split('/');
        assert.equal(called.length, pattern.length, id);
        pattern.forEach((part, i) => { if (!part.startsWith(':')) assert.equal(called[i], part, id); });
    }
});

for (const id of Object.keys(CALLS)) {
    const { url, user } = CALLS[id];
    const { method } = PQ_SEAL_ROUTES[id];

    test(`${id}: answered sealed as it is unsealed, unsealed counted while the window is open, 426 after it`, async () => {
        // Unsealed, in the window: the route answers, and the request is counted with who sent it.
        const plain = await api.call(method, url, { body: REFUSED_BODY, user: user ?? null, headers: kit.CLIENT_HEADERS });
        assert.ok(plain.status >= 400 && plain.status < 500 && plain.status !== 426, `${method} ${url} answered ${plain.status}: ${plain.text}`);
        assert.deepEqual(await kit.unsealedCounts(id), { 'web|1.2.3': 1 });

        // Sealed: the same answer, sealed on the wire, and not counted as an older form.
        const sealed = await sealedCall(id, REFUSED_BODY);
        assert.equal(sealed.sealed, true, `the answer of ${method} ${url} crossed unsealed: ${sealed.res.text}`);
        assert.equal(sealed.res.status, plain.status);
        assert.equal(sealed.opened?.status, plain.status);
        assert.equal(sealed.opened?.body.error, plain.body.error);
        assert.equal(sealed.opened?.body.code, plain.body.code);
        assert.deepEqual(await kit.unsealedCounts(id), { 'web|1.2.3': 1 });

        // After the window: an unsealed request is refused before the route sees it, a sealed one is not.
        seal.afterWindow();
        const late = await api.call(method, url, { body: REFUSED_BODY, user: user ?? null, headers: kit.CLIENT_HEADERS });
        assert.equal(late.status, 426, late.text);
        assert.equal(late.body.code, 'client_update_required');
        assert.deepEqual(await kit.unsealedCounts(id), { 'web|1.2.3': 1 }, 'a refused request is not counted as accepted');
        const lateSealed = await sealedCall(id, REFUSED_BODY);
        assert.equal(lateSealed.sealed, true);
        assert.equal(lateSealed.opened?.status, plain.status);
    });
}

test('a client that names no version is counted without one', async () => {
    await api.call('POST', '/auth/admin-login', { body: REFUSED_BODY, headers: { 'x-beeflow-client': 'android' } });
    assert.deepEqual(await kit.unsealedCounts('auth.admin-login'), { 'android|-': 1 });
});

test('signup: the per-address budget counts the e-mail address inside the seal, not one bucket for every sealed signup', async () => {
    // More sealed signups than one address may make in an hour (AUTH_SIGNUP_TARGET_MAX, 5), each for another address.
    for (let i = 0; i < 7; i++) {
        const res = await sealedCall('auth.signup', { ...REFUSED_BODY, email: `person-${i}@example.test` });
        assert.equal(res.opened?.status, 400, `signup ${i + 1} answered ${res.res.status}: ${res.res.text}`);
        assert.equal(res.opened?.body.code, 'invalid_request');
    }
    // And the budget of one address still holds when its signups arrive sealed.
    const statuses = [];
    for (let i = 0; i < 7; i++) {
        const res = await sealedCall('auth.signup', { ...REFUSED_BODY, email: 'one-address@example.test' });
        statuses.push(res.sealed ? res.opened?.status : res.res.status);
    }
    assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429, 429]);
});

test('user create and update: the gate reads the role from the opened body', async () => {
    // An organisation admin may not hand out the platform role; the gate finds it in the body.
    const body = { username: 'newcomer', password: 'Marble-lantern-4471!', role: 'admin' };
    const created = await sealedCall('auth.user-create', body);
    assert.equal(created.opened?.status, 403, created.res.text);
    assert.equal(created.opened?.body.error, 'Cannot assign super admin role');

    const updated = await sealedCall('auth.user-update', { role: 'admin' });
    assert.equal(updated.opened?.status, 403, updated.res.text);
    assert.equal(updated.opened?.body.error, 'Cannot assign super admin role');
});
