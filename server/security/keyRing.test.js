// @typecheck
/**
 * Key rings (./keyRing.mts) through the field envelope (stores/lib/fieldEnvelope.js): a value names the version it
 * was sealed under, a value without a key id is tried legacy version first, and the key id is part of the tag.
 *
 * Run: cd server && node --test security/keyRing.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { makeKeyRing, isKeyRing, ringKid, mapRing, copyKey } = require('./keyRing.mts');
const { buildEnvelope, openEnvelope } = require('../stores/lib/fieldEnvelope');

const v1 = crypto.randomBytes(32);
const v2 = crypto.randomBytes(32);
const ring = makeKeyRing({ kid: 'p:x:2', keys: new Map([['p:x:2', v2], ['p:x:1', v1]]), legacyKid: 'p:x:1' });

test('a ring is the active key, and seals with its key id', () => {
    assert.ok(isKeyRing(ring) && ring.equals(v2));
    const env = buildEnvelope('text', ring, 'aad');
    assert.strictEqual(env.kid, 'p:x:2');
    assert.strictEqual(openEnvelope(env, ring, 'aad'), 'text');
    assert.strictEqual(openEnvelope(env, v2, 'aad'), 'text', 'the version key alone opens it too');
});

test('a value without a key id opens with the legacy version, and with a plain key as before', () => {
    const old = buildEnvelope('old', v1, 'aad');
    assert.strictEqual(old.kid, undefined);
    assert.strictEqual(openEnvelope(old, ring, 'aad'), 'old');
    assert.strictEqual(openEnvelope(buildEnvelope('plain', v2, 'aad'), ring, 'aad'), 'plain', 'the other versions are tried after it');
});

test('the key id is bound: removed, swapped or unknown, the value does not open', () => {
    const env = buildEnvelope('text', ring, 'aad');
    assert.throws(() => openEnvelope({ ...env, kid: undefined }, ring, 'aad'), /decryption failed/);
    assert.throws(() => openEnvelope({ ...env, kid: 'p:x:1' }, ring, 'aad'), /decryption failed/);
    assert.throws(() => openEnvelope({ ...env, kid: 'p:x:9' }, ring, 'aad'), /decryption failed/);
});

test('a derived ring derives every version; a copy keeps the ring; Buffer.from drops it', () => {
    const derive = (/** @type {Buffer} */ k) => crypto.createHash('sha256').update(k).digest();
    const child = mapRing(ring, derive);
    assert.strictEqual(ringKid(child), 'p:x:2');
    assert.ok(child.equals(derive(v2)));
    const old = buildEnvelope('old', derive(v1), 'aad');
    assert.strictEqual(openEnvelope(old, child, 'aad'), 'old');
    assert.strictEqual(ringKid(copyKey(ring)), 'p:x:2');
    assert.strictEqual(ringKid(Buffer.from(ring)), null);
});
