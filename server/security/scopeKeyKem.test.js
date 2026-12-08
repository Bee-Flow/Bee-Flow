// @typecheck
/**
 * A scope key wrapped to one member (./scopeKeyKem.mts) and the short-lived cache of unwrapped keys
 * (./scopeKeyCache.mts).
 *
 * Run: cd server && node --test security/scopeKeyKem.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { generateKemKeyPair, kemKidOf, publicKeyOf, wrapToMember, unwrapForMember } = require('./scopeKeyKem.mts');
const { makeKeyCache, KEY_CACHE_TTL_MS } = require('./scopeKeyCache.mts');

const ann = generateKemKeyPair();
const bob = generateKemKeyPair();
const scopeKey = crypto.randomBytes(32);
const KID = 'p:project-1:1';

test('a key pair: the id is derived from the public key, and the secret key gives the same public key back', () => {
    assert.match(ann.kid, /^[0-9a-f]{16}$/);
    assert.strictEqual(ann.kid, kemKidOf(ann.publicKey));
    assert.notStrictEqual(ann.kid, bob.kid);
    assert.ok(publicKeyOf(ann.secretKey).equals(ann.publicKey));
});

test('a wrap opens with the member\'s secret key, and every wrap is different', () => {
    const wrap = wrapToMember({ scopeKey, publicKey: ann.publicKey, kid: KID, userId: 'ann' });
    assert.strictEqual(wrap.split('.').length, 3);
    assert.notStrictEqual(wrap, wrapToMember({ scopeKey, publicKey: ann.publicKey, kid: KID, userId: 'ann' }));
    const opened = unwrapForMember({ wrap, secretKey: ann.secretKey, kid: KID, userId: 'ann' });
    assert.ok(opened && opened.equals(scopeKey));
});

test('a wrap does not open for another member, another key id or another secret key', () => {
    const wrap = wrapToMember({ scopeKey, publicKey: ann.publicKey, kid: KID, userId: 'ann' });
    assert.strictEqual(unwrapForMember({ wrap, secretKey: ann.secretKey, kid: KID, userId: 'bob' }), null);
    assert.strictEqual(unwrapForMember({ wrap, secretKey: ann.secretKey, kid: 'p:project-1:2', userId: 'ann' }), null);
    assert.strictEqual(unwrapForMember({ wrap, secretKey: bob.secretKey, kid: KID, userId: 'ann' }), null);
});

test('a changed or malformed wrap does not open', () => {
    const wrap = wrapToMember({ scopeKey, publicKey: ann.publicKey, kid: KID, userId: 'ann' });
    const [enc, iv, ct] = wrap.split('.');
    const flip = (/** @type {string} */ part) => {
        const buf = Buffer.from(part, 'base64url');
        buf[buf.length - 1] ^= 1;
        return buf.toString('base64url');
    };
    const open = (/** @type {string} */ value) => unwrapForMember({ wrap: value, secretKey: ann.secretKey, kid: KID, userId: 'ann' });
    assert.strictEqual(open([enc, iv, flip(ct)].join('.')), null);
    assert.strictEqual(open([enc, flip(iv), ct].join('.')), null);
    assert.strictEqual(open([flip(enc), iv, ct].join('.')), null);
    assert.strictEqual(open([enc, iv, Buffer.from(ct, 'base64url').subarray(0, 40).toString('base64url')].join('.')), null, 'a cut tag');
    assert.strictEqual(open('not.a-wrap'), null);
    assert.strictEqual(open(/** @type {any} */ (null)), null);
});

test('only a 32-byte key is wrapped', () => {
    assert.throws(() => wrapToMember({ scopeKey: crypto.randomBytes(16), publicKey: ann.publicKey, kid: KID, userId: 'ann' }), TypeError);
});

// ── The cache ───────────────────────────────────────────────────────────────

test('the cache hands out copies: clearing one, or the key that was stored, does not reach the entry', () => {
    const cache = makeKeyCache({ max: 10 });
    const key = crypto.randomBytes(32);
    const expected = Buffer.from(key);
    cache.set('k|e', key);
    key.fill(0);
    const first = /** @type {Buffer} */ (cache.get('k|e'));
    assert.ok(first.equals(expected));
    first.fill(0);
    assert.ok(/** @type {Buffer} */ (cache.get('k|e')).equals(expected));
});

test('an entry that is pushed out or expires is wiped without touching a copy a caller still holds', () => {
    let now = 1000;
    const cache = makeKeyCache({ max: 2, now: () => now });
    const a = crypto.randomBytes(32);
    cache.set('a', a);
    const held = /** @type {Buffer} */ (cache.get('a'));
    cache.set('b', crypto.randomBytes(32));
    cache.set('c', crypto.randomBytes(32));
    assert.strictEqual(cache.get('a'), null, 'the least recently used entry went out');
    assert.ok(held.equals(a), 'the caller\'s copy is intact');

    const heldB = /** @type {Buffer} */ (cache.get('b'));
    const expectedB = Buffer.from(heldB);
    now += KEY_CACHE_TTL_MS + 1;
    assert.strictEqual(cache.get('b'), null, 'an entry lives 60 seconds at most');
    assert.ok(heldB.equals(expectedB));
    assert.strictEqual(cache.size(), 1);
});

test('reading an entry keeps it in; drop removes by prefix or everything', () => {
    const cache = makeKeyCache({ max: 2 });
    cache.set('a|e', crypto.randomBytes(32));
    cache.set('b|e', crypto.randomBytes(32));
    cache.get('a|e');
    cache.set('c|u:ann', crypto.randomBytes(32));
    assert.ok(cache.get('a|e'), 'the entry that was read stayed');
    assert.strictEqual(cache.get('b|e'), null);
    cache.drop('c|');
    assert.strictEqual(cache.get('c|u:ann'), null);
    cache.drop();
    assert.strictEqual(cache.size(), 0);
});

test('without a limit every entry is kept until it expires, and expired ones are wiped in passing', () => {
    let now = 0;
    const cache = makeKeyCache({ max: 0, now: () => now });
    for (let i = 0; i < 255; i++) cache.set(`old-${i}`, crypto.randomBytes(32));
    assert.strictEqual(cache.size(), 255);
    now += KEY_CACHE_TTL_MS + 1;
    cache.set('fresh', crypto.randomBytes(32));
    assert.strictEqual(cache.size(), 1);
});
