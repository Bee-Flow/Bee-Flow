// @typecheck
'use strict';

/**
 * license/pqs.mts against the vectors it shares with the licence server
 * (pqs.vectors.json, generated there): the canonical JSON, the bytes the second
 * signature covers, the kid of a key, and what each of the three tokens is.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test license/pqs.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const pqs = require('./pqs.mts');
const vectors = require('./pqs.vectors.json');
const { signHybrid, pq, claims } = require('./licenseJwt.testkit');

const vectorPq = pqs.pqPublicKeyFromPem(vectors.pq.spki_pem);
const resolveVectorKey = (/** @type {string} */ kid) => (kid === vectors.pq.kid ? vectorPq.key : null);
/** @param {string} token */
const parts = (token) => {
    const [h, p, s] = token.split('.');
    return { h, s, payload: JSON.parse(Buffer.from(p, 'base64url').toString('utf8')), signingInput: `${h}.${p}` };
};

test('canonical JSON: the cases the licence server wrote down', () => {
    assert.ok(vectors.canonical_json_cases.length >= 5);
    for (const c of vectors.canonical_json_cases) assert.equal(pqs.canonicalJson(c.input), c.output);
});

test('canonical JSON: undefined is dropped in an object and null in an array, as JSON.stringify does', () => {
    assert.equal(pqs.canonicalJson({ b: undefined, a: [undefined, () => 1, 1] }), '{"a":[null,null,1]}');
    assert.equal(pqs.canonicalJson({ when: new Date(0) }), '{"when":"1970-01-01T00:00:00.000Z"}');
    assert.equal(pqs.canonicalJson(undefined), undefined);
});

test('the message: the domain, the header segment as it stands, and the canonical payload without pqs', () => {
    const d = vectors.valid_detail;
    assert.equal(pqs.canonicalJson(d.payload_without_pqs), d.canonical_json);
    assert.equal(pqs.pqMessage(d.header_segment, d.payload_without_pqs).toString('base64url'), d.message_b64url);
    // A pqs claim on the payload is not part of what is signed.
    assert.equal(pqs.pqMessage(d.header_segment, { ...d.payload_without_pqs, pqs: { anything: 1 } }).toString('base64url'), d.message_b64url);
    assert.ok(pqs.pqMessage(d.header_segment, d.payload_without_pqs).toString('utf8').startsWith(`bf-pqs-v1.${d.header_segment}.`));
});

test('the kid of an ML-DSA-87 key is sha256 over its SPKI DER, 16 hex characters; another key is refused', () => {
    assert.equal(vectorPq.kid, vectors.pq.kid);
    const der = crypto.createPublicKey(vectors.pq.spki_pem).export({ type: 'spki', format: 'der' });
    assert.equal(vectorPq.kid, crypto.createHash('sha256').update(der).digest('hex').slice(0, 16));
    assert.throws(() => pqs.pqPublicKeyFromPem(vectors.rsa.spki_pem), /not an ML-DSA-87 public key/);
});

test('the three tokens: all carry a valid RS256 signature, and only the second signature tells them apart', async () => {
    for (const [name, vector] of Object.entries(vectors.tokens)) {
        const t = parts(vector.token);
        const rsaOk = crypto.verify('RSA-SHA256', Buffer.from(t.signingInput),
            { key: vectors.rsa.spki_pem, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(t.s, 'base64url'));
        assert.equal(rsaOk, true, `${name}: RS256`);
        const check = await pqs.checkPqs(t.h, t.payload, resolveVectorKey);
        assert.equal(check.status, vector.expect, name);
        if (check.status === 'invalid') assert.equal(check.error, 'pqs_bad_signature', name);
        if (check.status === 'valid') assert.equal(check.kid, vectors.pq.kid);
    }
    assert.deepEqual(Object.keys(vectors.tokens).sort(), ['payload_tampered_after_pqs', 'pqs_tampered', 'valid']);
});

test('no claim is missing; a kid nobody holds a key for is unknown, not invalid', async () => {
    const t = parts(vectors.tokens.valid.token);
    const { pqs: _claim, ...without } = t.payload;
    assert.deepEqual(await pqs.checkPqs(t.h, without, resolveVectorKey), { status: 'missing' });
    assert.deepEqual(await pqs.checkPqs(t.h, t.payload, () => null), { status: 'unknown_kid', kid: vectors.pq.kid });
    assert.deepEqual(await pqs.checkPqs(t.h, t.payload, null), { status: 'unknown_kid', kid: vectors.pq.kid });
    assert.deepEqual(await pqs.checkPqs(t.h, t.payload, async () => { throw new Error('store down'); }), { status: 'unknown_kid', kid: vectors.pq.kid });
});

test('a claim that is there and not of this form is invalid, whatever key is offered', async () => {
    const t = parts(vectors.tokens.valid.token);
    const good = t.payload.pqs;
    /** @type {Array<[unknown, string]>} */
    const cases = [
        [null, 'pqs_malformed'],
        ['sig', 'pqs_malformed'],
        [[good], 'pqs_malformed'],
        [{ ...good, v: 2 }, 'pqs_bad_version'],
        [{ ...good, v: '1' }, 'pqs_bad_version'],
        [{ ...good, alg: 'ML-DSA-65' }, 'pqs_bad_alg'],
        [{ ...good, alg: 'RS256' }, 'pqs_bad_alg'],
        [{ ...good, kid: '' }, 'pqs_malformed'],
        [{ ...good, kid: 7 }, 'pqs_malformed'],
        [{ ...good, sig: '' }, 'pqs_malformed'],
        [{ ...good, sig: `${good.sig}=` }, 'pqs_malformed'],
        [{ ...good, sig: 'A'.repeat(9000) }, 'pqs_malformed'],
        [{ ...good, sig: good.sig.slice(0, -8) }, 'pqs_bad_signature'],
    ];
    for (const [claim, error] of cases) {
        assert.deepEqual(await pqs.checkPqs(t.h, { ...t.payload, pqs: claim }, resolveVectorKey), { status: 'invalid', error }, String(JSON.stringify(claim)).slice(0, 60));
    }
});

test('a signature by one ML-DSA-87 key does not verify under another, nor under an RSA key, nor for another header', async () => {
    const token = signHybrid(claims({}));
    const t = parts(token);
    assert.deepEqual(await pqs.checkPqs(t.h, t.payload, () => pq().publicKey), { status: 'valid', kid: pq().kid });
    assert.equal((await pqs.checkPqs(t.h, t.payload, () => vectorPq.key)).status, 'invalid');
    assert.equal((await pqs.checkPqs(t.h, t.payload, () => vectors.rsa.spki_pem)).status, 'invalid');
    const otherHeader = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'another' })).toString('base64url');
    assert.equal((await pqs.checkPqs(otherHeader, t.payload, () => pq().publicKey)).status, 'invalid');
});
