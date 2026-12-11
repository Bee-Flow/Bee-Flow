// @typecheck
'use strict';

/**
 * The second signature on a licence (license/verify.js, pqsPolicy.mts), with the
 * crypto transition window on an injected clock:
 *
 *   - both signatures good: accepted, inside the window and after it;
 *   - a second signature that is there and wrong: refused, also inside the window;
 *   - no second signature (or one under a key nobody holds): accepted and counted
 *     while the window is open, refused with `pqs_required` once it has closed;
 *   - something this installation accepted before stays accepted.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test license/verify.pqs.test.js
 */

process.env.NODE_ENV = 'test';
delete process.env.LICENSE_JWKS_URL;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const verify = require('./verify');
const vectors = require('./pqs.vectors.json');
const { enforcePqs } = require('./pqsPolicy.mts');
const { publicKey, sign, signHybrid, pq, pqKeyPair, claims } = require('./licenseJwt.testkit');
const { startWindow } = require('../testUtils/cryptoTransitionWindow');

/** @type {Awaited<ReturnType<typeof startWindow>>} */
let w;
before(async () => {
    w = await startWindow();
    verify._setPublicKeyForTesting(publicKey);
    verify._setPqPublicKeysForTesting([pq().publicKey]);
});
after(async () => {
    verify._setPublicKeyForTesting(null);
    verify._setPqPublicKeysForTesting(null);
    await w.stop();
});
beforeEach(() => w.insideTheWindow());

test('a licence with both signatures is accepted, inside the window and after it', async () => {
    const token = signHybrid(claims({ license_id: 'lic_both' }));
    for (const move of [w.insideTheWindow, w.afterTheWindow]) {
        move();
        const r = await verify.verifyToken(token);
        assert.equal(r.valid, true, r.error);
        assert.equal(r.payload.license_id, 'lic_both');
    }
});

test('a second signature that is there and wrong is refused, also while the window is open', async () => {
    const good = signHybrid(claims({}));
    const otherPair = pqKeyPair();
    /** @type {Array<[string, string, string]>} */
    const cases = [
        ['signed by another ML-DSA-87 key under the trusted kid', signHybrid(claims({}), { pqPair: { ...otherPair, kid: pq().kid } }), 'pqs_bad_signature'],
        ['another version', signHybrid(claims({}), { pqs: { v: 2 } }), 'pqs_bad_version'],
        ['another algorithm', signHybrid(claims({}), { pqs: { alg: 'ML-DSA-44' } }), 'pqs_bad_alg'],
        ['no signature in the claim', signHybrid(claims({}), { pqs: { sig: '' } }), 'pqs_malformed'],
    ];
    for (const [name, token, error] of cases) {
        assert.deepEqual(await verify.verifyToken(token), { valid: false, error }, name);
    }
    assert.equal((await verify.verifyToken(good)).valid, true);
    assert.equal((await w.counted()).total, 0, 'a wrong signature is a refusal, not an older form');
});

test('the vectors of the licence server: one licence is accepted, the two tampered ones are refused', async () => {
    const opts = {
        now: vectors.valid_detail.payload_without_pqs.iat + 60,
        publicKeyOverride: vectors.rsa.spki_pem,
        pqKeyResolver: (/** @type {string} */ kid) => (kid === vectors.pq.kid ? vectors.pq.spki_pem : null),
    };
    const ok = await verify.verifyToken(vectors.tokens.valid.token, opts);
    assert.equal(ok.valid, true, ok.error);
    assert.deepEqual(await verify.verifyToken(vectors.tokens.pqs_tampered.token, opts), { valid: false, error: 'pqs_bad_signature' });
    assert.deepEqual(await verify.verifyToken(vectors.tokens.payload_tampered_after_pqs.token, opts), { valid: false, error: 'pqs_bad_signature' });
});

test('a licence without the second signature: accepted and counted inside the window, refused after it', async () => {
    const token = sign(claims({ license_id: 'lic_old' }));
    const before = (await w.counted()).total;

    const inside = await verify.verifyToken(token);
    assert.equal(inside.valid, true, inside.error);
    const counted = await w.counted();
    assert.equal(counted.total, before + 1);
    assert.ok(counted.byDetail.licence >= 1, 'counted under what it was');

    w.afterTheWindow();
    assert.deepEqual(await verify.verifyToken(token), { valid: false, error: 'pqs_required' });
    assert.equal((await w.counted()).total, before + 1, 'a refusal is not counted as a use');
});

test('a second signature under a key this server does not hold is weighed like a missing one', async () => {
    const stranger = pqKeyPair();
    const token = signHybrid(claims({}), { pqPair: stranger });
    const inside = await verify.verifyToken(token);
    assert.equal(inside.valid, true, inside.error);
    w.afterTheWindow();
    assert.deepEqual(await verify.verifyToken(token), { valid: false, error: 'pqs_required' });
    // The same token once its key is known.
    const known = await verify.verifyToken(token, { pqKeyResolver: (kid) => (kid === stranger.kid ? stranger.publicKey : null) });
    assert.equal(known.valid, true, known.error);
});

test('with CRYPTO_FALLBACK_DAYS=0 the window never closes', async () => {
    process.env.CRYPTO_FALLBACK_DAYS = '0';
    try {
        w.afterTheWindow();
        const r = await verify.verifyToken(sign(claims({})));
        assert.equal(r.valid, true, r.error);
    } finally {
        delete process.env.CRYPTO_FALLBACK_DAYS;
    }
});

test('the policy by itself: new and stored, by status', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const withPqs = JSON.parse(Buffer.from(signHybrid(claims({})).split('.')[1], 'base64url').toString('utf8'));
    const { pqs: _claim, ...withoutPqs } = withPqs;
    const resolveKey = (/** @type {string} */ kid) => (kid === pq().kid ? pq().publicKey : null);
    const ask = (/** @type {unknown} */ payload, /** @type {'new' | 'stored'} */ mode) => enforcePqs({ headerSegment: header, payload, resolveKey, what: 'test', mode });

    w.afterTheWindow();
    assert.deepEqual(await ask(withPqs, 'new'), { ok: true, status: 'valid', kid: pq().kid });
    assert.deepEqual(await ask(withoutPqs, 'new'), { ok: false, status: 'missing', error: 'pqs_required' });
    assert.deepEqual(await ask(withoutPqs, 'stored'), { ok: true, status: 'missing' });
    const wrong = { ...withPqs, tier: 'full' };
    assert.deepEqual(await ask(wrong, 'new'), { ok: false, status: 'invalid', error: 'pqs_bad_signature' });
    assert.deepEqual(await ask(wrong, 'stored'), { ok: false, status: 'invalid', error: 'pqs_bad_signature' }, 'kept or not, a wrong signature is refused');

    w.insideTheWindow();
    assert.deepEqual(await ask(withoutPqs, 'new'), { ok: true, status: 'missing' });
    assert.deepEqual(await ask(wrong, 'new'), { ok: false, status: 'invalid', error: 'pqs_bad_signature' });
    assert.ok((await w.counted()).byDetail['test (kept)'] >= 1);
});
