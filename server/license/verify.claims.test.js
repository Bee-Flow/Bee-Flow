'use strict';

/**
 * license/verify.js: the time claims at their boundaries, and which public key
 * a production server will take.
 *
 *   - `exp` is the first second the licence is no longer valid: a token whose
 *     `exp` is now is expired, one second later it is not.
 *   - `nbf` is honoured with 60 seconds of clock leeway: a token that starts
 *     further ahead than that is refused, one that starts within it is not.
 *   - the bundled development key is a development key: a production server
 *     never takes it, whatever LICENSE_ALLOW_BUNDLED_KEY says.
 *
 * The key pair is generated per run. The bundled key file is not in a fresh
 * clone, so the test answers for that one path on the shared `fs` object
 * (verify.js calls fs.existsSync / fs.readFileSync as members).
 *
 * Run: cd server && node --test license/verify.claims.test.js
 */

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const verify = require('./verify');
const trustKeys = require('./trustKeys.mts');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

/** A licence JWT signed with this run's private key. */
function sign(claims) {
    const signingInput = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING });
    return `${signingInput}.${b64url(sig)}`;
}

const NOW = 1_900_000_000;
const claims = (over) => ({ iss: verify.EXPECTED_ISSUER, sub: 'org_test', tier: 'pro', license_id: 'lic_claims', iat: NOW - 10, exp: NOW + 3600, ...over });
const check = (over) => verify.verifyToken(sign(claims(over)), { now: NOW, publicKeyOverride: publicKey });

// ── exp ─────────────────────────────────────────────────────────────────

test('exp: a token that expires this very second is expired', async () => {
    assert.deepEqual(await check({ exp: NOW }), { valid: false, error: 'token_expired' });
});

test('exp: a token that expires one second from now is still valid', async () => {
    const r = await check({ exp: NOW + 1 });
    assert.equal(r.valid, true, r.error);
});

// ── required claims ─────────────────────────────────────────────────────

test('a token without a licence id, or with an empty one, is refused as such', async () => {
    assert.deepEqual(await check({ license_id: undefined }), { valid: false, error: 'missing_license_id' });
    assert.deepEqual(await check({ license_id: '' }), { valid: false, error: 'missing_license_id' });
    assert.deepEqual(await check({ license_id: 7 }), { valid: false, error: 'missing_license_id' });
});

test('a token without an expiry, or with one that is not a number, is refused as such', async () => {
    assert.deepEqual(await check({ exp: undefined }), { valid: false, error: 'missing_exp' });
    assert.deepEqual(await check({ exp: String(NOW + 3600) }), { valid: false, error: 'missing_exp' });
});

test('a token whose header names another type than JWT is refused before its signature is looked at', async () => {
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'at+jwt' }));
    const token = `${header}.${b64url(JSON.stringify(claims({})))}.c2ln`;
    assert.deepEqual(await verify.verifyToken(token, { now: NOW, publicKeyOverride: publicKey }), { valid: false, error: 'unexpected_typ: at+jwt' });
});

// ── nbf ─────────────────────────────────────────────────────────────────

test('nbf: a token that starts beyond the 60-second leeway is not yet valid', async () => {
    assert.deepEqual(await check({ nbf: NOW + 61 }), { valid: false, error: 'token_not_yet_valid' });
    assert.deepEqual(await check({ nbf: NOW + 86400 }), { valid: false, error: 'token_not_yet_valid' });
});

test('nbf: a token that starts within the leeway, now or in the past is valid', async () => {
    for (const nbf of [NOW + 60, NOW, NOW - 3600]) {
        const r = await check({ nbf });
        assert.equal(r.valid, true, `nbf ${nbf - NOW}s from now: ${r.error}`);
    }
});

test('nbf: a token without the claim is valid', async () => {
    const r = await check({});
    assert.equal(r.valid, true, r.error);
});

// ── Which key answers, per environment ──────────────────────────────────
// What a production server trusts (the keys built into its image, and no
// setting) is trustKeys.test.js. Here: the development key file next to the
// module is a development key.

const BUNDLED = /bundled-public-key\.pem$/;
const realExists = fs.existsSync;
const realRead = fs.readFileSync;
const ENV_KEYS = ['NODE_ENV', 'LICENSE_PUBLIC_KEY', 'LICENSE_PUBLIC_KEY_FILE', 'LICENSE_ALLOW_BUNDLED_KEY'];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const emptyTrustDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-trust-'));

/** A server whose only key is the bundled one, in the given environment, with no key built in. */
function serverWithOnlyTheBundledKey(env) {
    for (const k of ENV_KEYS) delete process.env[k];
    Object.assign(process.env, env);
    fs.existsSync = (p) => (BUNDLED.test(String(p)) ? true : realExists(p));
    fs.readFileSync = (p, ...rest) => (BUNDLED.test(String(p)) ? publicKey : realRead(p, ...rest));
    verify._setPublicKeyForTesting(null);
    trustKeys.__resetForTests({ trustDir: emptyTrustDir });
}

function restoreServer() {
    fs.existsSync = realExists;
    fs.readFileSync = realRead;
    for (const k of ENV_KEYS) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
    }
    verify._setPublicKeyForTesting(null);
    trustKeys.__resetForTests({ trustDir: null });
}

beforeEach(restoreServer);
after(() => { restoreServer(); fs.rmSync(emptyTrustDir, { recursive: true, force: true }); });

test('production: the bundled key is refused, so a token it signed has no key to verify against', async () => {
    serverWithOnlyTheBundledKey({ NODE_ENV: 'production' });
    assert.deepEqual(verify.loadPublicKey(), { key: null, source: null });
    assert.deepEqual(await verify.verifyToken(sign(claims({})), { now: NOW }), { valid: false, error: 'no_public_key_configured' });
});

test('production: no value of LICENSE_ALLOW_BUNDLED_KEY lets the bundled key in', () => {
    for (const value of ['true', '1', 'yes', 'TRUE', '']) {
        serverWithOnlyTheBundledKey({ NODE_ENV: 'production', LICENSE_ALLOW_BUNDLED_KEY: value });
        assert.deepEqual(verify.loadPublicKey(), { key: null, source: null }, `LICENSE_ALLOW_BUNDLED_KEY=${JSON.stringify(value)}`);
    }
});

test('outside production the bundled key is taken without the switch', async () => {
    serverWithOnlyTheBundledKey({ NODE_ENV: 'development' });
    assert.deepEqual(verify.loadPublicKey(), { key: publicKey, source: 'bundled' });
    const r = await verify.verifyToken(sign(claims({})), { now: NOW });
    assert.equal(r.valid, true, r.error);
});

test('outside production a configured key is used and the bundled one is never consulted', () => {
    serverWithOnlyTheBundledKey({ NODE_ENV: 'development', LICENSE_PUBLIC_KEY: publicKey });
    assert.deepEqual(verify.loadPublicKey(), { key: publicKey, source: 'env' });
});
