import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';

import {
    PURPOSES, formatRecoveryKey, generateRecoveryKey, isV2Envelope, openDekForSession, parseRecoveryKey,
    recoveryWrapKey, sealDekForSession, unwrapDek, wrapDek, wrapKeyFromExport,
} from './index.mjs';
import { VECTOR_INPUTS, checkVectors, countingRandom } from './vectors.mjs';

const require = createRequire(import.meta.url);
const frozen = JSON.parse(fs.readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const random = (/** @type {number} */ n) => new Uint8Array(crypto.randomBytes(n));

test('the recorded vectors replay byte for byte and open', () => {
    assert.deepEqual(checkVectors(frozen), []);
});

test('a wrap opens only with its own key and purpose', () => {
    const dek = random(32);
    const key = wrapKeyFromExport(VECTOR_INPUTS.exportKey, PURPOSES.password);
    const env = wrapDek(dek, key, PURPOSES.password, random);
    assert.equal(isV2Envelope(env), true);
    assert.deepEqual(unwrapDek(env, key, PURPOSES.password), dek);
    assert.equal(unwrapDek(env, key, PURPOSES.pin), null, 'another purpose');
    assert.equal(unwrapDek(env, wrapKeyFromExport(VECTOR_INPUTS.sessionKey, PURPOSES.password), PURPOSES.password), null, 'another key');
    assert.equal(unwrapDek({ ...env, data: env.data.replace(/^./, (c) => (c === '0' ? '1' : '0')) }, key, PURPOSES.password), null, 'tampered');
    assert.equal(unwrapDek({ ...env, authTag: env.authTag.slice(0, 24) }, key, PURPOSES.password), null, 'a short tag is refused');
    assert.equal(unwrapDek({ iv: env.iv, authTag: env.authTag, data: env.data }, key, PURPOSES.password), null, 'an older envelope is not ours');
});

test('the session layer is bound to the sign-in', () => {
    const dek = random(32);
    const env = sealDekForSession(dek, VECTOR_INPUTS.sessionKey, 'login-1', random);
    assert.deepEqual(openDekForSession(env, VECTOR_INPUTS.sessionKey, 'login-1'), dek);
    assert.equal(openDekForSession(env, VECTOR_INPUTS.sessionKey, 'login-2'), null);
    assert.equal(openDekForSession(env, VECTOR_INPUTS.exportKey, 'login-1'), null);
});

test('node:crypto with a 16-byte tag opens what the shared code wraps', () => {
    const dek = random(32);
    const key = recoveryWrapKey(random(32), random(32));
    const env = wrapDek(dek, key, PURPOSES.recovery, countingRandom(9));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'hex'), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(`bf-opaque-v2|${PURPOSES.recovery}`));
    decipher.setAuthTag(Buffer.from(env.authTag, 'hex'));
    const out = Buffer.concat([decipher.update(Buffer.from(env.data, 'hex')), decipher.final()]);
    assert.deepEqual(new Uint8Array(out), dek);
});

test('the recovery key format is the server\'s', () => {
    const primitives = require('../../auth/encryptionPrimitives.js');
    const { raw, formatted } = generateRecoveryKey(random);
    assert.equal(formatted, primitives.formatRecoveryKey(Buffer.from(raw)));
    assert.deepEqual(new Uint8Array(primitives.parseRecoveryKey(formatted)), raw);
    assert.deepEqual(parseRecoveryKey(formatted.toLowerCase().replaceAll('-', ' ')), raw);
    assert.equal(parseRecoveryKey('ZZ'), null);
    assert.equal(formatRecoveryKey(raw).split('-').length, 8);
});
