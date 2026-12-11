import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    PQ_SEAL_LENGTHS, PQ_SEAL_ROUTES, PQ_SEAL_ROUTE_IDS, PqSealError, ROUTE_ID_SHAPE, isRouteIdShape,
    b64uDecode, b64uEncode, generateKeyPair, hasSealMarker, isPqSealRouteId, isSealedRequest,
    kidOf, openRequest, openResponse, sealRequest, sealResponse,
} from './index.mjs';

const pair = generateKeyPair({ seed: new Uint8Array(32).fill(9) });
const ROUTE = 'auth.admin-login';

/** @param {() => unknown} fn @param {string} code */
function throwsCode(fn, code) {
    assert.throws(fn, (err) => err instanceof PqSealError && err.code === code);
}

/** @param {string} text the same text with its first character changed */
const flip = (text) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1);

test('a key pair has the documented lengths and its id is the hash of the public key', () => {
    assert.equal(pair.publicKey.length, PQ_SEAL_LENGTHS.publicKey);
    assert.equal(pair.secretKey.length, PQ_SEAL_LENGTHS.secretKey);
    assert.match(pair.kid, /^[0-9a-f]{16}$/);
    assert.equal(kidOf(pair.publicKey), pair.kid);
    assert.equal(generateKeyPair({ seed: new Uint8Array(32).fill(9) }).kid, pair.kid, 'a seed gives one key pair');
    assert.notEqual(generateKeyPair().kid, generateKeyPair().kid, 'without a seed every pair is new');
    throwsCode(() => kidOf(new Uint8Array(10)), 'bad_key');
    throwsCode(() => generateKeyPair({ seed: new Uint8Array(31) }), 'bad_key');
});

test('a sealed request opens to its body and time, and both sides hold the same answer key', () => {
    const body = { username: 'ada', password: 'correct-horse-battery-staple', deep: { list: [1, 'two', null] } };
    const { wire, resKey } = sealRequest({ routeId: ROUTE, kid: pair.kid, publicKey: pair.publicKey, body, now: 1234 });
    assert.equal(isSealedRequest(wire), true);
    assert.deepEqual(Object.keys(wire), ['pq', 'kid', 'enc', 'iv', 'ct']);
    assert.equal(b64uDecode(wire.enc)?.length, PQ_SEAL_LENGTHS.kemCiphertext);
    assert.ok(!JSON.stringify(wire).includes('correct-horse'), 'nothing of the body is readable');

    const opened = openRequest({ routeId: ROUTE, secretKey: pair.secretKey, wire });
    assert.deepEqual(opened.body, body);
    assert.equal(opened.ts, 1234);
    assert.equal(opened.kid, pair.kid);
    assert.deepEqual(opened.resKey, resKey);

    const answer = sealResponse({ routeId: ROUTE, kid: pair.kid, resKey: opened.resKey, status: 401, body: { error: 'no' } });
    assert.deepEqual(Object.keys(answer), ['pq', 'iv', 'ct']);
    assert.deepEqual(openResponse({ routeId: ROUTE, kid: pair.kid, resKey, wire: answer }), { status: 401, body: { error: 'no' } });
});

test('two seals of the same body share no bytes that matter', () => {
    const a = sealRequest({ routeId: ROUTE, kid: pair.kid, publicKey: pair.publicKey, body: { x: 1 } });
    const b = sealRequest({ routeId: ROUTE, kid: pair.kid, publicKey: pair.publicKey, body: { x: 1 } });
    assert.notEqual(a.wire.enc, b.wire.enc);
    assert.notEqual(a.wire.iv, b.wire.iv);
    assert.notEqual(a.wire.ct, b.wire.ct);
    assert.notDeepEqual(a.resKey, b.resKey);
});

test('a request does not open on another route, under another key, or after a change', () => {
    const { wire } = sealRequest({ routeId: ROUTE, kid: pair.kid, publicKey: pair.publicKey, body: { x: 1 } });
    const other = generateKeyPair({ seed: new Uint8Array(32).fill(3) });

    throwsCode(() => openRequest({ routeId: 'auth.signup', secretKey: pair.secretKey, wire }), 'auth_failed');
    throwsCode(() => openRequest({ routeId: ROUTE, secretKey: other.secretKey, wire }), 'auth_failed');
    throwsCode(() => openRequest({ routeId: ROUTE, secretKey: pair.secretKey, wire: { ...wire, kid: other.kid } }), 'auth_failed');
    for (const name of /** @type {const} */ (['enc', 'iv', 'ct'])) {
        throwsCode(() => openRequest({ routeId: ROUTE, secretKey: pair.secretKey, wire: { ...wire, [name]: flip(wire[name]) } }), 'auth_failed');
    }
});

test('a body that is not a seal of this version is refused as a format, not opened', () => {
    const { wire } = sealRequest({ routeId: ROUTE, kid: pair.kid, publicKey: pair.publicKey, body: {} });
    const refused = [
        null, 'text', [], {}, { ...wire, pq: 'v2' }, { ...wire, kid: 'UPPERCASE0000000' }, { ...wire, enc: wire.enc.slice(4) },
        { ...wire, iv: `${wire.iv}AAAA` }, { ...wire, ct: 'AAAA' }, { ...wire, ct: `${wire.ct}=` }, { ...wire, enc: 12 },
    ];
    for (const value of refused) throwsCode(() => openRequest({ routeId: ROUTE, secretKey: pair.secretKey, wire: value }), 'bad_format');
    throwsCode(() => openRequest({ routeId: 'Bad|Route', secretKey: pair.secretKey, wire }), 'bad_route');
    throwsCode(() => sealRequest({ routeId: ROUTE, kid: pair.kid, publicKey: new Uint8Array(5), body: {} }), 'bad_key');

    assert.equal(hasSealMarker({ pq: 'v9' }), true, 'any body that claims a seal is handled as one');
    assert.equal(hasSealMarker({ username: 'ada' }), false);
    assert.equal(hasSealMarker(Object.create({ pq: 'v1' })), false, 'an inherited marker is not a marker');
});

test('an answer opens only with the key of its own request, on its own route', () => {
    const one = sealRequest({ routeId: ROUTE, kid: pair.kid, publicKey: pair.publicKey, body: {} });
    const two = sealRequest({ routeId: ROUTE, kid: pair.kid, publicKey: pair.publicKey, body: {} });
    const answer = sealResponse({ routeId: ROUTE, kid: pair.kid, resKey: one.resKey, status: 200, body: { ok: true } });
    throwsCode(() => openResponse({ routeId: ROUTE, kid: pair.kid, resKey: two.resKey, wire: answer }), 'auth_failed');
    throwsCode(() => openResponse({ routeId: 'auth.signup', kid: pair.kid, resKey: one.resKey, wire: answer }), 'auth_failed');
    throwsCode(() => openResponse({ routeId: ROUTE, kid: pair.kid, resKey: one.resKey, wire: { ...answer, ct: flip(answer.ct) } }), 'auth_failed');
    throwsCode(() => openResponse({ routeId: ROUTE, kid: pair.kid, resKey: one.resKey, wire: { ok: true } }), 'bad_format');
    // A sealed request is not an answer: the two use different keys and different authenticated data.
    throwsCode(() => openResponse({ routeId: ROUTE, kid: pair.kid, resKey: one.resKey, wire: one.wire }), 'auth_failed');
});

test('base64url round-trips every length and refuses what no encoder writes', () => {
    for (let n = 0; n < 40; n++) {
        const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
        const text = b64uEncode(bytes);
        assert.equal(text, Buffer.from(bytes).toString('base64url'));
        assert.deepEqual(b64uDecode(text), bytes);
    }
    for (const bad of ['A', 'AA==', 'AB', 'AAB', 'a+b/', 'a b', 'é', 12, null, undefined]) assert.equal(b64uDecode(bad), null, String(bad));
});

test('the character check of a route id agrees with its pattern', () => {
    const samples = [...PQ_SEAL_ROUTE_IDS, 'a', 'a.b-c', 'a..b', '.a', 'a.', 'a-', 'A', 'a b', 'a|b', 'é', '', 'x'.repeat(64), 'x'.repeat(65)];
    for (const id of samples) assert.equal(isRouteIdShape(id), id.length <= 64 && ROUTE_ID_SHAPE.test(id), id);
    for (const bad of [null, undefined, 12, {}]) assert.equal(isRouteIdShape(bad), false);
});

test('route ids are well-formed names and each names one endpoint', () => {
    assert.ok(PQ_SEAL_ROUTE_IDS.length > 0);
    const endpoints = new Set();
    for (const id of PQ_SEAL_ROUTE_IDS) {
        assert.match(id, ROUTE_ID_SHAPE);
        assert.ok(id.length <= 64);
        const { method, path } = PQ_SEAL_ROUTES[id];
        assert.notEqual(method, 'GET', 'a sealed route has a body');
        assert.ok(path.startsWith('/auth/'));
        endpoints.add(`${method} ${path}`);
    }
    assert.equal(endpoints.size, PQ_SEAL_ROUTE_IDS.length);
    assert.equal(isPqSealRouteId('auth.admin-login'), true);
    assert.equal(isPqSealRouteId('toString'), false);
});
