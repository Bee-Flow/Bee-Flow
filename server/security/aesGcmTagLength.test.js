/**
 * Every AES-256-GCM helper accepts only a full 16-byte authentication tag.
 *
 * GCM in node:crypto takes a shorter tag than the one it wrote unless the
 * decipher is created with `authTagLength`: a value whose stored tag is cut to
 * its first four bytes still opens. Each case below seals a value with the
 * helper, cuts the stored tag to four bytes, and expects the helper to refuse
 * it the way it refuses any other damaged value.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test security/aesGcmTagLength.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test, after } = require('node:test');

const KEY = crypto.randomBytes(32);
const KEY_B64 = KEY.toString('base64');

/** The first four bytes of a hex tag. */
const shortHex = (hex) => String(hex).slice(0, 8);

test('encryptionPrimitives.unwrapDEK refuses a 4-byte tag', () => {
    const { wrapDEK, unwrapDEK } = require('../auth/encryptionPrimitives');
    const dek = crypto.randomBytes(32);
    const wrapped = wrapDEK(dek, KEY, 'dek-wrap:u1');
    assert.ok(unwrapDEK(wrapped, KEY, 'dek-wrap:u1')?.equals(dek), 'the full tag opens');
    const shortTag = Buffer.from(wrapped.authTag, 'base64').subarray(0, 4).toString('base64');
    assert.equal(unwrapDEK({ ...wrapped, authTag: shortTag }, KEY, 'dek-wrap:u1'), null);
});

test('fieldEnvelope.openEnvelope refuses a 4-byte tag', () => {
    const { buildEnvelope, openEnvelope, FieldDecryptError } = require('../stores/lib/fieldEnvelope');
    const env = buildEnvelope('secret', KEY, 'ctx');
    assert.equal(openEnvelope(env, KEY, 'ctx'), 'secret');
    assert.throws(() => openEnvelope({ ...env, tag: shortHex(env.tag) }, KEY, 'ctx'), FieldDecryptError);
});

test('secretBox.decrypt refuses a 4-byte tag', () => {
    const { createSecretBox } = require('../utils/secretBox');
    const box = createSecretBox('a-test-secret', 'a-test-salt');
    const blob = box.encrypt({ token: 'x' });
    assert.deepEqual(box.decrypt(blob), { token: 'x' });
    const [iv, tag, data] = blob.split(':');
    assert.equal(box.decrypt(`${iv}:${shortHex(tag)}:${data}`), null);
});

test('messageEncryption.tryDecryptMessages refuses a 4-byte tag (v1 and v2)', () => {
    const { encryptMessages, tryDecryptMessages } = require('../stores/agent/messageEncryption');
    for (const [conv, user] of [[null, null], ['c1', 'u1']]) {
        const stored = encryptMessages('[{"role":"user"}]', KEY_B64, conv, user);
        assert.equal(tryDecryptMessages(stored, KEY_B64, conv, user).ok, true);
        const env = JSON.parse(stored);
        const cut = JSON.stringify({ ...env, authTag: shortHex(env.authTag) });
        assert.equal(tryDecryptMessages(cut, KEY_B64, conv, user).ok, false);
    }
});

test('masterKeyEnvelopes.tryDecrypt refuses a 4-byte tag', () => {
    const { encryptTagged, tryDecrypt } = require('../scripts/lib/masterKeyEnvelopes');
    const env = JSON.parse(encryptTagged('secret', KEY, 'appcred-v1'));
    assert.equal(tryDecrypt(env, KEY), 'secret');
    assert.equal(tryDecrypt({ ...env, authTag: shortHex(env.authTag) }, KEY), null);
});

test('orgVault.decrypt keeps refusing a 4-byte tag', () => {
    process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'a'.repeat(64);
    const vault = require('../stores/orgVault');
    const env = JSON.parse(vault.encrypt('secret', 'org-1'));
    assert.equal(vault.decrypt(JSON.stringify(env), 'org-1'), 'secret');
    assert.equal(vault.decrypt(JSON.stringify({ ...env, authTag: shortHex(env.authTag) }), 'org-1'), null);
});

test('appPasswords.getAppPassword refuses a stored 4-byte tag', async (t) => {
    process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'a'.repeat(64);
    const { usePglitePool } = require('../testUtils/pglitePool');
    const { pg, close } = usePglitePool();
    after(close);
    const { initDB } = require('../stores/user/schema');
    await initDB();
    const store = require('../stores/user/appPasswords');
    assert.equal(await store.storeAppPassword('u-tag', 'alice', 'app-pass'), true);
    assert.equal((await store.getAppPassword('u-tag'))?.password, 'app-pass');

    const { rows } = await pg.query('SELECT "appPassword" FROM users WHERE id = $1', ['u-tag']);
    const env = JSON.parse(rows[0].appPassword);
    await pg.query('UPDATE users SET "appPassword" = $1 WHERE id = $2',
        [JSON.stringify({ ...env, authTag: shortHex(env.authTag) }), 'u-tag']);
    t.mock.method(require('../telemetry/log'), 'error', () => {});
    assert.equal(await store.getAppPassword('u-tag'), null);
});
