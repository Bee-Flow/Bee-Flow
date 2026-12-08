// @typecheck strict
/**
 * The transport seal on a route, through a real express app and the terminal error handler: a
 * sealed body reaches the schema and the handler opened, every JSON answer goes back sealed,
 * and each refusal carries its code. The client side is the shared one the browser and the
 * phone run (shared/pqSeal/client.mjs), so this is the exchange end to end.
 *
 * Run: node --require ./testUtils/registerFeatures.js --test auth/pqSeal/middleware.test.js
 */

'use strict';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const h = require('../../testUtils/routeHarness');
const { validate } = require('../../core/http/validate');
const { HttpError } = require('../../core/http/errors');
const { z } = require('../../utils/zod');
const { createPqSeal, pqSeal, isPqSealed, clientVersionOf } = require('./middleware.mts');
const { createPqKeyRouter } = require('./keyRoutes.mts');
const {
    PQ_SEAL_ALG, b64uEncode, createSealedClient, generateKeyPair, isSealedResponse, openResponse, sealRequest,
} = require('../../shared/pqSeal/index.mjs');

const ROUTE = 'test.echo';
const current = generateKeyPair({ seed: new Uint8Array(32).fill(4) });
const previous = generateKeyPair({ seed: new Uint8Array(32).fill(5) });
const stranger = generateKeyPair({ seed: new Uint8Array(32).fill(6) });

const world = {
    now: Date.parse('2026-12-08T10:00:00.000Z'),
    fallbackOpen: true,
    /** @type {string[]} */
    legacy: [],
    /** @type {Array<{ body: unknown, sealed: boolean }>} */
    handled: [],
};

const seal = createPqSeal({
    secretKeyFor: async (kid) => (kid === current.kid ? current.secretKey.slice() : kid === previous.kid ? previous.secretKey.slice() : null),
    isFallbackOpen: () => world.fallbackOpen,
    noteLegacyUse: (kind, detail) => { world.legacy.push(`${kind}:${detail}`); },
    now: () => world.now,
});

const Echo = z.object({ name: z.string().min(1), mode: z.enum(['ok', 'created', 'refuse', 'crash', 'empty']).optional() }).strict();

const router = express.Router();
router.post('/echo', seal(ROUTE), validate({ body: Echo }), (req, res) => {
    world.handled.push({ body: req.body, sealed: isPqSealed(req) });
    const { name, mode } = req.body;
    if (mode === 'refuse') throw new HttpError(401, 'invalid_credentials', 'Invalid credentials');
    if (mode === 'crash') throw new Error('database password is hunter2');
    if (mode === 'empty') return res.status(204).end();
    return res.status(mode === 'created' ? 201 : 200).json({ hello: name });
});
router.use(createPqKeyRouter({
    publicKeyInfo: async () => ({ v: 1, alg: PQ_SEAL_ALG, kid: current.kid, publicKey: b64uEncode(current.publicKey), previousKid: previous.kid }),
}));

const api = h.serve('/auth', router, { user: null });
after(api.close);

/** The shared client over this test server. @param {{ pair?: typeof current }} [opts] */
function client({ pair = current } = {}) {
    let first = true;
    return createSealedClient({
        now: () => world.now,
        // The first key this client holds may be an old one; after that it asks the server.
        fetchKey: async () => {
            if (first && pair !== current) {
                first = false;
                return { status: 200, body: { v: 1, alg: PQ_SEAL_ALG, kid: pair.kid, publicKey: b64uEncode(pair.publicKey), previousKid: null } };
            }
            first = false;
            const res = await api.call('GET', '/auth/pq/key');
            return { status: res.status, body: res.body };
        },
        send: async (method, url, body) => {
            const res = await api.call(method, url, { body });
            return { status: res.status, body: res.body };
        },
    });
}

/** One sealed call by hand, for looking at the raw answer. @param {unknown} body @param {{ pair?: typeof current, now?: number, routeId?: string }} [opts] */
async function rawSealed(body, { pair = current, now = world.now, routeId = ROUTE } = {}) {
    const { wire, resKey } = sealRequest({ routeId, kid: pair.kid, publicKey: pair.publicKey, body, now });
    const res = await api.call('POST', '/auth/echo', { body: wire });
    return { res, resKey, kid: pair.kid };
}

beforeEach(() => {
    world.fallbackOpen = true;
    world.legacy.length = 0;
    world.handled.length = 0;
    delete process.env.PQ_SEAL_MAX_SKEW_MS;
});

test('a sealed request reaches the schema and the handler opened, and its answer comes back sealed', async () => {
    const answer = await client().sealedRequest(ROUTE, 'POST', '/auth/echo', { name: 'Ada' });
    assert.deepEqual(answer, { status: 200, body: { hello: 'Ada' }, sealed: true });
    assert.deepEqual(world.handled, [{ body: { name: 'Ada' }, sealed: true }]);
    assert.deepEqual(world.legacy, [], 'a sealed request is not an older form');
});

test('on the wire the answer is a seal and nothing else, never cached', async () => {
    const { res, resKey, kid } = await rawSealed({ name: 'a-name-nobody-should-read', mode: 'created' });
    assert.equal(res.status, 201);
    assert.equal(isSealedResponse(res.body), true);
    assert.deepEqual(Object.keys(/** @type {object} */ (res.body)), ['pq', 'iv', 'ct']);
    assert.ok(!res.text.includes('a-name-nobody-should-read'));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(openResponse({ routeId: ROUTE, kid, resKey, wire: res.body }), { status: 201, body: { hello: 'a-name-nobody-should-read' } });
});

test('errors after the seal opened are sealed too: the schema refusal, a refusal of the handler, a crash', async () => {
    const c = client();
    const invalid = await c.sealedRequest(ROUTE, 'POST', '/auth/echo', { nme: 'typo' });
    assert.equal(invalid.status, 400);
    assert.equal(/** @type {any} */ (invalid.body).code, 'invalid_request');
    assert.deepEqual(world.handled, [], 'the handler never ran');

    const refused = await c.sealedRequest(ROUTE, 'POST', '/auth/echo', { name: 'Ada', mode: 'refuse' });
    assert.equal(refused.status, 401);
    assert.equal(/** @type {any} */ (refused.body).code, 'invalid_credentials');

    const { res, resKey, kid } = await rawSealed({ name: 'Ada', mode: 'crash' });
    assert.equal(res.status, 500);
    assert.equal(isSealedResponse(res.body), true);
    const opened = openResponse({ routeId: ROUTE, kid, resKey, wire: res.body });
    assert.equal(opened.status, 500);
    assert.equal(/** @type {any} */ (opened.body).error, 'Internal server error');
});

test('an answer without a JSON body goes out as it is', async () => {
    const answer = await client().sealedRequest(ROUTE, 'POST', '/auth/echo', { name: 'Ada', mode: 'empty' });
    assert.equal(answer.status, 204);
    assert.equal(answer.body, null);
});

test('a request sealed to the previous key is opened; one sealed to a key the server never had gets 409 pq_kid_unknown', async () => {
    const old = await rawSealed({ name: 'Ada' }, { pair: previous });
    assert.equal(old.res.status, 200);
    assert.deepEqual(openResponse({ routeId: ROUTE, kid: previous.kid, resKey: old.resKey, wire: old.res.body }).body, { hello: 'Ada' });

    const unknown = await rawSealed({ name: 'Ada' }, { pair: stranger });
    assert.equal(unknown.res.status, 409);
    assert.equal(/** @type {any} */ (unknown.res.body).code, 'pq_kid_unknown');
    assert.deepEqual(world.handled.length, 1, 'only the first reached the handler');
});

test('a client holding a rotated-away key fetches the new one and gets its answer', async () => {
    const answer = await client({ pair: stranger }).sealedRequest(ROUTE, 'POST', '/auth/echo', { name: 'Ada' });
    assert.deepEqual(answer, { status: 200, body: { hello: 'Ada' }, sealed: true });
});

test('a seal that does not open, or is not one, is 400 pq_seal_invalid and never reaches the schema', async () => {
    const { wire } = sealRequest({ routeId: ROUTE, kid: current.kid, publicKey: current.publicKey, body: { name: 'Ada' }, now: world.now });
    const elsewhere = sealRequest({ routeId: 'auth.admin-login', kid: current.kid, publicKey: current.publicKey, body: { name: 'Ada' }, now: world.now }).wire;
    const bodies = [
        { ...wire, ct: (wire.ct[0] === 'A' ? 'B' : 'A') + wire.ct.slice(1) },
        { ...wire, enc: 'AAAA' },
        { ...wire, kid: 'not-a-key-id' },
        { ...wire, pq: 'v2' },
        { pq: 'v1' },
        elsewhere,
    ];
    for (const body of bodies) {
        const res = await api.call('POST', '/auth/echo', { body });
        assert.equal(res.status, 400, JSON.stringify(Object.keys(body)));
        assert.equal(/** @type {any} */ (res.body).code, 'pq_seal_invalid');
    }
    assert.deepEqual(world.handled, []);
});

test('a request sealed more than PQ_SEAL_MAX_SKEW_MS ago (or ahead) is 400 pq_seal_stale, answered sealed', async () => {
    for (const now of [world.now - 300_001, world.now + 300_001]) {
        const { res, resKey, kid } = await rawSealed({ name: 'Ada' }, { now });
        assert.equal(res.status, 400);
        const opened = openResponse({ routeId: ROUTE, kid, resKey, wire: res.body });
        assert.equal(/** @type {any} */ (opened.body).code, 'pq_seal_stale');
    }
    assert.equal((await rawSealed({ name: 'Ada' }, { now: world.now - 300_000 })).res.status, 200, 'the limit itself is in time');
    assert.equal(world.handled.length, 1);

    process.env.PQ_SEAL_MAX_SKEW_MS = '1000';
    assert.equal((await rawSealed({ name: 'Ada' }, { now: world.now - 1_001 })).res.status, 400);
    process.env.PQ_SEAL_MAX_SKEW_MS = '0';
    assert.equal((await rawSealed({ name: 'Ada' }, { now: world.now - 86_400_000 })).res.status, 200, '0: not checked');
});

test('while the window is open a request without a seal is served as before, and counted by route, client and version', async () => {
    const res = await api.call('POST', '/auth/echo', { body: { name: 'Ada' }, headers: { 'X-Beeflow-Client': 'android', 'X-Beeflow-Client-Version': '1.4.2' } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { hello: 'Ada' });
    assert.deepEqual(world.handled, [{ body: { name: 'Ada' }, sealed: false }]);

    await api.call('POST', '/auth/echo', { body: { name: 'Ada' } });
    await api.call('POST', '/auth/echo', { body: { name: 'Ada' }, headers: { 'X-Beeflow-Client': 'made-up', 'X-Beeflow-Client-Version': '<script>' } });
    assert.deepEqual(world.legacy, [
        'unsealed_request:test.echo|android|1.4.2',
        'unsealed_request:test.echo|unknown|-',
        'unsealed_request:test.echo|unknown|-',
    ]);
});

test('after the window a request without a seal is 426 client_update_required; a sealed one is served', async () => {
    world.fallbackOpen = false;
    const res = await api.call('POST', '/auth/echo', { body: { name: 'Ada' } });
    assert.equal(res.status, 426);
    assert.equal(/** @type {any} */ (res.body).code, 'client_update_required');
    assert.deepEqual(world.handled, []);
    assert.deepEqual(world.legacy, [], 'a refused request is not a use');

    assert.equal((await client().sealedRequest(ROUTE, 'POST', '/auth/echo', { name: 'Ada' })).status, 200);
});

test('the key endpoint answers the public key, cacheable for five minutes, and 503 when there is none', async () => {
    const res = await api.call('GET', '/auth/pq/key');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { v: 1, alg: PQ_SEAL_ALG, kid: current.kid, publicKey: b64uEncode(current.publicKey), previousKid: previous.kid });
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300');

    /** @type {unknown[]} */
    const logged = [];
    const broken = h.serve('/auth', createPqKeyRouter({ publicKeyInfo: async () => { throw new Error('no master key'); }, log: { error: (...args) => { logged.push(args); } } }), { user: null });
    try {
        const down = await broken.call('GET', '/auth/pq/key');
        assert.equal(down.status, 503);
        assert.equal(/** @type {any} */ (down.body).code, 'pq_seal_unavailable');
        assert.ok(!down.text.includes('master key'));
        assert.equal(logged.length, 1);
    } finally {
        await broken.close();
    }
});

test('pqSeal() mounts only route ids of the shared list', () => {
    assert.equal(typeof pqSeal('auth.admin-login'), 'function');
    // @ts-expect-error not a route id
    assert.throws(() => pqSeal('auth.nope'), /not a route id/);
});

test('a client version is a short plain token or nothing', () => {
    assert.equal(clientVersionOf('2026.12.08.1'), '2026.12.08.1');
    assert.equal(clientVersionOf(' 1.4.2-beta+7 '), '1.4.2-beta+7');
    for (const bad of [undefined, 12, '', 'a|b', 'x'.repeat(25), '1.0 (build 3)', ['1', '2']]) assert.equal(clientVersionOf(bad), '-');
});
