// @typecheck strict
'use strict';

/**
 * ISO 27001 A.8.24, cryptography: next to the envelope-encryption verdict the
 * check lists the primitives in use (the auditor's crypto register), each with
 * whether this server confirms it. The list is evidence, never the reason for
 * the status.
 *
 * Run: cd server && node --test compliance/checks/iso27001/a8-24-cryptography.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const check = require('./a8-24-cryptography');

/** @param {Record<string, string | undefined>} env */
async function evaluateWith(env) {
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    try {
        for (const [k, v] of Object.entries(env)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
        return await check.evaluate();
    } finally {
        for (const [k, v] of Object.entries(saved)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
}

test('the primitives in use are listed: transport seal, ML-DSA-87, AES-256-GCM, HKDF/HMAC-SHA384, OPAQUE', async () => {
    const result = await evaluateWith({ MASTER_ENCRYPTION_KEY: 'set', SESSION_SECRET: 'set', OPAQUE_SERVER_SETUP: undefined });
    assert.equal(result.status, 'pass', result.details);
    const inventory = /** @type {Array<{ id: string, algorithm: string, confirmed: boolean }>} */ (result.evidence.primitives);
    assert.deepEqual(inventory.map((p) => p.id), ['transport_seal', 'signatures', 'content_encryption', 'key_derivation', 'password_auth']);
    const byId = Object.fromEntries(inventory.map((p) => [p.id, p]));
    assert.match(byId.transport_seal.algorithm, /ML-KEM-1024 \+ ECDH P-384/);
    assert.match(byId.signatures.algorithm, /ML-DSA-87/);
    assert.match(byId.content_encryption.algorithm, /AES-256-GCM/);
    assert.match(byId.key_derivation.algorithm, /HKDF-SHA384, HMAC-SHA384/);
    assert.match(byId.password_auth.algorithm, /OPAQUE/);
    // Node 24 (OpenSSL 3.5) signs with ML-DSA-87; the seal module declares its hybrid KEM.
    assert.equal(byId.transport_seal.confirmed, true);
    assert.equal(byId.signatures.confirmed, true);
    assert.equal(byId.content_encryption.confirmed, true);
    assert.equal(byId.key_derivation.confirmed, true);
    assert.equal(byId.password_auth.confirmed, false, 'no OPAQUE_SERVER_SETUP in this test');
    assert.match(result.details, /ML-DSA-87/);
    assert.match(result.details, /OPAQUE .*not confirmed on this server/);
});

test('the inventory is evidence only: a missing master key still decides the status', async () => {
    const result = await evaluateWith({ MASTER_ENCRYPTION_KEY: undefined, SESSION_SECRET: 'set' });
    assert.equal(result.status, 'warn');
    assert.equal(/** @type {unknown[]} */ (result.evidence.primitives).length, 5);
});
