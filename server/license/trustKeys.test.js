// @typecheck
'use strict';

/**
 * license/trustKeys.mts: which keys a server trusts.
 *
 *   - production: the files in the trust directory and nothing else; a key given by setting is
 *     ignored, with one warning;
 *   - a release image (the marker its build writes) is production whatever NODE_ENV says;
 *   - outside production a key given by setting counts, before the trust directory;
 *   - the licence server's key set counts only as a token that BOTH a pinned RS256 key and a
 *     pinned ML-DSA-87 key signed; the last accepted one is kept and verified again before use;
 *   - what an earlier version remembered without a signature is dropped in production.
 *
 * The trust directory is a temporary one with keys made for the run; the key set is a stand-in
 * `fetch`, the config store a map.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test license/trustKeys.test.js
 */

process.env.NODE_ENV = 'test';
delete process.env.LICENSE_JWKS_URL;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeSwaps } = require('../testUtils/swaps');

const log = require('../telemetry/log');
const configStore = require('../stores/configStore');
const verify = require('./verify');
const trustKeys = require('./trustKeys.mts');
const { signWith, signHybrid, pqKeyPair, claims } = require('./licenseJwt.testkit');
const { startWindow } = require('../testUtils/cryptoTransitionWindow');

const JWKS_URL = 'https://license.example.test/v1/jwks.json';
const SIG_URL = 'https://license.example.test/v1/jwks.sig';
const ENV = ['NODE_ENV', 'LICENSE_JWKS_URL', 'LICENSE_PUBLIC_KEY', 'LICENSE_PUBLIC_KEY_FILE', 'LICENSE_ALLOW_BUNDLED_KEY', 'LICENSE_PQ_PUBLIC_KEY', 'LICENSE_PQ_PUBLIC_KEY_FILE', 'MODULES_PUBLIC_KEY', 'MODULES_PUBLIC_KEY_FILE'];
const savedEnv = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));

function rsaPair(bits = 2048) {
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: bits });
    const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    return {
        privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        publicKey: publicPem,
        kid: crypto.createHash('sha256').update(publicPem).digest('hex').slice(0, 16),
        jwk: () => ({ ...pair.publicKey.export({ format: 'jwk' }), kid: crypto.createHash('sha256').update(publicPem).digest('hex').slice(0, 16), use: 'sig', alg: 'RS256' }),
    };
}
const pemOf = (/** @type {any} */ key) => (key && typeof key !== 'string' ? key.export({ type: 'spki', format: 'pem' }).toString() : key);

// Pinned in the image: one RS256 key and one ML-DSA-87 key. Served by the licence server: a
// second pair of each. Nobody's: a third.
const pinnedRsa = rsaPair();
const pinnedPq = pqKeyPair();
const servedRsa = rsaPair();
const servedPq = pqKeyPair();
const foreignRsa = rsaPair();
const foreignPq = pqKeyPair();

const trustDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-trust-'));
const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-trust-empty-'));
fs.writeFileSync(path.join(trustDir, `rs256-${pinnedRsa.kid}.pub`), pinnedRsa.publicKey);
fs.writeFileSync(path.join(trustDir, `ml-dsa-87-${pinnedPq.kid}.pub`), pinnedPq.publicKey);
// The marker a release image's build writes, and a path where there is none (a checkout).
const markerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-release-'));
const releaseMarker = path.join(markerDir, '.release-image');
const noMarker = path.join(markerDir, 'absent');
fs.writeFileSync(releaseMarker, 'release image\n');

/** The key set the licence server publishes, as the token it signs. */
function keySetToken({ rsa = pinnedRsa, pqPair = pinnedPq, revokedRsa = [], revokedPq = [], over = {}, second = true } = {}) {
    const payload = {
        iss: 'license.beeflow.nl/keys', token_use: 'key_set', iat: Math.floor(Date.now() / 1000),
        jwks: { keys: [pinnedRsa.jwk(), servedRsa.jwk()], revoked_kids: revokedRsa },
        jwks_pq: {
            keys: [pinnedPq, servedPq].map((k) => ({ kid: k.kid, alg: 'ML-DSA-87', use: 'sig', spki_pem: k.publicKey, status: 'active' })),
            revoked_kids: revokedPq,
        },
        ...over,
    };
    const header = { alg: 'RS256', typ: 'JWT', kid: rsa.kid };
    return second ? signHybrid(payload, { privateKey: rsa.privateKey, pqPair, header }) : signWith(payload, rsa.privateKey, header);
}

/** What each address answers, which addresses were asked, the config store, and the warnings. */
/** @type {Record<string, unknown>} */
let served = {};
/** @type {string[]} */
let asked = [];
/** @type {Map<string, any>} */
const config = new Map();
/** @type {string[]} */
let warnings = [];
let clock = Date.now();

const { swap, restore } = makeSwaps();
/** @type {Awaited<ReturnType<typeof startWindow>>} */
let w;
before(async () => {
    w = await startWindow();
    swap(globalThis, 'fetch', async (/** @type {string} */ url) => {
        asked.push(String(url));
        return String(url) in served ? new Response(JSON.stringify(served[String(url)]), { status: 200 }) : new Response('{}', { status: 404 });
    });
    swap(configStore, 'getConfig', async (/** @type {string} */ key) => config.get(key) ?? null);
    swap(configStore, 'setConfig', async (/** @type {string} */ key, /** @type {any} */ value) => { config.set(key, value); });
    swap(configStore, 'deleteConfig', async (/** @type {string} */ key) => { config.delete(key); });
    swap(log, 'warn', (/** @type {unknown[]} */ ...args) => { warnings.push(args.join(' ')); });
    swap(log, 'info', () => {});
    swap(Date, 'now', () => clock);
});
after(async () => {
    restore();
    for (const name of ENV) {
        if (savedEnv[name] === undefined) delete process.env[name];
        else process.env[name] = savedEnv[name];
    }
    trustKeys.__resetForTests({ trustDir: null, releaseMarker: null });
    fs.rmSync(trustDir, { recursive: true, force: true });
    fs.rmSync(markerDir, { recursive: true, force: true });
    fs.rmSync(emptyDir, { recursive: true, force: true });
    await w.stop();
});

/**
 * A server in `env` (NODE_ENV and the settings under test) with the given trust directory, run
 * from a checkout (no release marker) unless `marker` names one.
 */
function server(env, dir = trustDir, marker = noMarker) {
    for (const name of ENV) delete process.env[name];
    Object.assign(process.env, { NODE_ENV: 'production', ...env });
    trustKeys.__resetForTests({ trustDir: dir, releaseMarker: marker });
}
beforeEach(() => {
    served = {};
    asked = [];
    warnings = [];
    config.clear();
    clock += 60 * 60 * 1000;
    w.insideTheWindow();
});
const settled = () => new Promise((resolve) => setImmediate(resolve));

// ── Pinned keys ─────────────────────────────────────────────────────────────

test('production: the trust directory is the only source, and a token is verified against it', async () => {
    server({});
    assert.deepEqual(trustKeys.loadPublicKey(), { key: pinnedRsa.publicKey, source: 'pinned' });
    const pinned = trustKeys.pinnedKeys();
    assert.deepEqual(pinned.rsa.map((k) => [k.kid, k.source]), [[pinnedRsa.kid, 'pinned']]);
    assert.deepEqual(pinned.pq.map((k) => [k.kid, k.source]), [[pinnedPq.kid, 'pinned']]);

    w.afterTheWindow();
    const good = await verify.verifyToken(signHybrid(claims({}), { privateKey: pinnedRsa.privateKey, pqPair: pinnedPq }));
    assert.equal(good.valid, true, good.error);
    assert.deepEqual(await verify.verifyToken(signHybrid(claims({}), { privateKey: foreignRsa.privateKey, pqPair: pinnedPq })), { valid: false, error: 'invalid_signature' });
    assert.deepEqual(await verify.verifyToken(signHybrid(claims({}), { privateKey: pinnedRsa.privateKey, pqPair: foreignPq })), { valid: false, error: 'pqs_required' });
    assert.deepEqual(warnings.filter((line) => line.includes('ignored')), []);
    assert.equal(warnings.filter((line) => line.includes(`names key ${foreignPq.kid}`)).length, 1, 'a kid nobody holds is always logged');
});

test('production: a key given by setting is ignored, with one warning that names the settings', async () => {
    const keyFile = path.join(emptyDir, 'given.pem');
    fs.writeFileSync(keyFile, foreignRsa.publicKey);
    try {
        server({
            LICENSE_PUBLIC_KEY: foreignRsa.publicKey.replaceAll('\n', '\\n'),
            LICENSE_PUBLIC_KEY_FILE: keyFile,
            LICENSE_ALLOW_BUNDLED_KEY: 'true',
            LICENSE_PQ_PUBLIC_KEY: foreignPq.publicKey,
            LICENSE_PQ_PUBLIC_KEY_FILE: keyFile,
        });
        assert.deepEqual(trustKeys.loadPublicKey(), { key: pinnedRsa.publicKey, source: 'pinned' });
        assert.equal(pemOf(await trustKeys.resolveRsaKey(foreignRsa.kid)), pinnedRsa.publicKey, 'the given key answers for no kid');
        assert.equal(await trustKeys.resolvePqKey(foreignPq.kid), null);

        w.afterTheWindow();
        const selfMade = signHybrid(claims({ tier: 'enterprise' }), { privateKey: foreignRsa.privateKey, pqPair: foreignPq });
        assert.deepEqual(await verify.verifyToken(selfMade), { valid: false, error: 'invalid_signature' });

        trustKeys.loadPublicKey();
        trustKeys.pinnedKeys();
        const ignored = warnings.filter((line) => line.includes('ignored'));
        assert.equal(ignored.length, 1, warnings.join('\n'));
        for (const name of ['LICENSE_PUBLIC_KEY', 'LICENSE_PUBLIC_KEY_FILE', 'LICENSE_ALLOW_BUNDLED_KEY', 'LICENSE_PQ_PUBLIC_KEY', 'LICENSE_PQ_PUBLIC_KEY_FILE']) {
            assert.ok(ignored[0].includes(name), name);
        }
        assert.equal(ignored[0].includes('BEGIN PUBLIC KEY'), false, 'the warning names settings, not values');
    } finally {
        fs.rmSync(keyFile, { force: true });
    }
});

test('a release image with NODE_ENV=development still trusts only the keys built into it, with one warning', async () => {
    const keyFile = path.join(emptyDir, 'given-release.txt');
    fs.writeFileSync(keyFile, foreignRsa.publicKey);
    try {
        server({
            NODE_ENV: 'development',
            LICENSE_PUBLIC_KEY: foreignRsa.publicKey.replaceAll('\n', '\\n'),
            LICENSE_PQ_PUBLIC_KEY: foreignPq.publicKey,
            MODULES_PUBLIC_KEY: foreignRsa.publicKey,
            MODULES_PUBLIC_KEY_FILE: keyFile,
        }, trustDir, releaseMarker);
        assert.equal(trustKeys.isReleaseImage(), true);
        assert.equal(trustKeys.pinnedOnly(), true);
        assert.deepEqual(trustKeys.loadPublicKey(), { key: pinnedRsa.publicKey, source: 'pinned' });
        assert.deepEqual(trustKeys.pinnedKeys().rsa.map((k) => k.source), ['pinned']);
        assert.deepEqual(trustKeys.pinnedKeys().pq.map((k) => k.source), ['pinned']);
        assert.equal(trustKeys.modulePublicKeyOverride(), null, 'a module package key by setting is ignored too');
        assert.equal(await trustKeys.resolvePqKey(foreignPq.kid), null);

        w.afterTheWindow();
        const selfMade = signHybrid(claims({ tier: 'enterprise' }), { privateKey: foreignRsa.privateKey, pqPair: foreignPq });
        assert.deepEqual(await verify.verifyToken(selfMade), { valid: false, error: 'invalid_signature' });

        trustKeys.modulePublicKeyOverride();
        const ignored = warnings.filter((line) => line.includes('ignored'));
        assert.equal(ignored.length, 1, warnings.join('\n'));
        for (const name of ['LICENSE_PUBLIC_KEY', 'LICENSE_PQ_PUBLIC_KEY', 'MODULES_PUBLIC_KEY', 'MODULES_PUBLIC_KEY_FILE']) {
            assert.ok(ignored[0].includes(name), name);
        }
    } finally {
        fs.rmSync(keyFile, { force: true });
    }
});

test('without the marker NODE_ENV=development counts the settings, the module package key included', () => {
    server({ NODE_ENV: 'development', MODULES_PUBLIC_KEY: foreignRsa.publicKey.replaceAll('\n', '\\n') });
    assert.equal(trustKeys.isReleaseImage(), false);
    assert.equal(trustKeys.pinnedOnly(), false);
    assert.equal(trustKeys.modulePublicKeyOverride(), foreignRsa.publicKey);
    assert.deepEqual(warnings, []);
});

test('a release image refuses a plain-http key set address whatever NODE_ENV says', async () => {
    server({ NODE_ENV: 'development', LICENSE_JWKS_URL: 'http://license.example.test/v1/jwks.json' }, trustDir, releaseMarker);
    served = { 'http://license.example.test/v1/jwks.sig': { token: keySetToken() } };
    assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), pinnedRsa.publicKey);
    assert.deepEqual(asked, []);
});

test('production: an empty setting is no setting, and warns about nothing', () => {
    server({ LICENSE_PUBLIC_KEY: '', LICENSE_PUBLIC_KEY_FILE: '  ' });
    trustKeys.pinnedKeys();
    assert.deepEqual(warnings, []);
});

test('production without a key built in: nothing verifies, whatever the settings say', async () => {
    server({ LICENSE_PUBLIC_KEY: foreignRsa.publicKey, LICENSE_ALLOW_BUNDLED_KEY: 'true' }, emptyDir);
    assert.deepEqual(trustKeys.loadPublicKey(), { key: null, source: null });
    assert.deepEqual(await verify.verifyToken(signHybrid(claims({}), { privateKey: foreignRsa.privateKey, pqPair: foreignPq })), { valid: false, error: 'no_public_key_configured' });
});

test('outside production a key given by setting counts, before the trust directory', async () => {
    const keyFile = path.join(emptyDir, 'given-pq.pem');
    fs.writeFileSync(keyFile, foreignPq.publicKey);
    try {
        server({ NODE_ENV: 'development', LICENSE_PUBLIC_KEY: foreignRsa.publicKey.replaceAll('\n', '\\n'), LICENSE_PQ_PUBLIC_KEY_FILE: keyFile });
        assert.deepEqual(trustKeys.loadPublicKey(), { key: foreignRsa.publicKey, source: 'env' });
        assert.deepEqual(trustKeys.pinnedKeys().rsa.map((k) => k.source), ['env', 'pinned']);
        assert.deepEqual(trustKeys.pinnedKeys().pq.map((k) => [k.kid, k.source]), [[foreignPq.kid, 'file'], [pinnedPq.kid, 'pinned']]);
        w.afterTheWindow();
        const r = await verify.verifyToken(signHybrid(claims({}), { privateKey: foreignRsa.privateKey, pqPair: foreignPq }));
        assert.equal(r.valid, true, r.error);
        assert.deepEqual(warnings.filter((line) => line.includes('ignored')), []);
    } finally {
        fs.rmSync(keyFile, { force: true });
    }
});

test('a file in the trust directory that is not a usable key is left out, with a warning', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-trust-mixed-'));
    try {
        const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
        fs.writeFileSync(path.join(dir, 'ec.pub'), ec);
        fs.writeFileSync(path.join(dir, 'small.pub'), rsaPair(1024).publicKey);
        fs.writeFileSync(path.join(dir, 'text.pub'), 'not a key');
        fs.writeFileSync(path.join(dir, 'notes.txt'), pinnedRsa.publicKey);
        fs.writeFileSync(path.join(dir, 'named-anything.pub'), pinnedPq.publicKey);
        server({}, dir);
        const pinned = trustKeys.pinnedKeys();
        assert.deepEqual(pinned.rsa, []);
        assert.deepEqual(pinned.pq.map((k) => k.kid), [pinnedPq.kid], 'a file is read for what it holds');
        assert.equal(warnings.length, 3, warnings.join('\n'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('the keys committed to license/trust/ carry the name of what they hold', () => {
    const dir = path.join(__dirname, 'trust');
    const names = fs.readdirSync(dir).filter((name) => name.endsWith('.pub'));
    assert.ok(names.includes('ml-dsa-87-d95d4a8fbc211400.pub'), 'the production ML-DSA-87 key is pinned');
    for (const name of names) {
        assert.equal(trustKeys.trustFileName(fs.readFileSync(path.join(dir, name), 'utf8')), name);
    }
    assert.equal(trustKeys.trustFileName(pinnedRsa.publicKey), `rs256-${pinnedRsa.kid}.pub`);
    assert.equal(trustKeys.trustFileName('not a key'), null);
});

// ── The signed key set ──────────────────────────────────────────────────────

test('production: a key set signed by both pinned keys is taken, kept, and the unsigned documents are never asked', async () => {
    server({ LICENSE_JWKS_URL: JWKS_URL });
    const token = keySetToken();
    served = { [SIG_URL]: { format: 'bf-key-set-v1', token }, [JWKS_URL]: { keys: [foreignRsa.jwk()] } };

    assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), servedRsa.publicKey);
    assert.equal(pemOf(await trustKeys.resolvePqKey(servedPq.kid)), servedPq.publicKey);
    assert.equal(pemOf(await trustKeys.resolveRsaKey(pinnedRsa.kid)), pinnedRsa.publicKey);
    assert.deepEqual(asked, [SIG_URL], 'one request, inside the cache window');
    await settled();
    assert.equal(config.get('beeflow_hub_signed_key_set').token, token);

    // A licence signed by the keys the key set brought.
    w.afterTheWindow();
    const header = { alg: 'RS256', typ: 'JWT', kid: servedRsa.kid };
    const r = await verify.verifyToken(signHybrid(claims({}), { privateKey: servedRsa.privateKey, pqPair: servedPq, header }));
    assert.equal(r.valid, true, r.error);
});

test('production: a key set that is not signed by BOTH pinned keys brings no key', async () => {
    /** @type {Array<[string, unknown]>} */
    const cases = [
        ['RS256 by a key that is not pinned', { token: keySetToken({ rsa: foreignRsa }) }],
        ['ML-DSA-87 by a key that is not pinned', { token: keySetToken({ pqPair: foreignPq }) }],
        ['no second signature', { token: keySetToken({ second: false }) }],
        ['a licence token of the same keys', { token: signHybrid(claims({ jwks: { keys: [servedRsa.jwk()] } }), { privateKey: pinnedRsa.privateKey, pqPair: pinnedPq }) }],
        ['another token use', { token: keySetToken({ over: { token_use: 'module_grant' } }) }],
        ['the plain documents under the signed address', { keys: [servedRsa.jwk()], jwks: { keys: [servedRsa.jwk()] } }],
        ['a token that is no token', { token: 'a.b' }],
    ];
    for (const [name, body] of cases) {
        server({ LICENSE_JWKS_URL: JWKS_URL });
        config.clear();
        served = {
            [SIG_URL]: body,
            [JWKS_URL]: { keys: [servedRsa.jwk()] },
            'https://license.example.test/v1/jwks-pq.json': { keys: [{ kid: servedPq.kid, alg: 'ML-DSA-87', spki_pem: servedPq.publicKey }] },
        };
        asked = [];
        assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), pinnedRsa.publicKey, `${name}: the served key is not taken`);
        assert.equal(await trustKeys.resolvePqKey(servedPq.kid), null, name);
        assert.ok(asked.every((url) => url === SIG_URL), `${name}: ${asked.join(' ')}`);
        await settled();
        assert.equal(config.has('beeflow_hub_signed_key_set'), false, name);
    }
});

test('production: a plain-http key set address is not asked at all', async () => {
    server({ LICENSE_JWKS_URL: 'http://license.example.test/v1/jwks.json' });
    served = { 'http://license.example.test/v1/jwks.sig': { token: keySetToken() } };
    assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), pinnedRsa.publicKey);
    assert.deepEqual(asked, []);
});

test('the kept key set bridges an unreachable licence server, after it is verified again', async () => {
    server({ LICENSE_JWKS_URL: JWKS_URL });
    config.set('beeflow_hub_signed_key_set', { token: keySetToken(), storedAt: new Date().toISOString() });
    assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), servedRsa.publicKey);
    assert.equal(pemOf(await trustKeys.resolvePqKey(servedPq.kid)), servedPq.publicKey);

    // The same store content under an image that pins other keys: the token no longer verifies.
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-trust-other-'));
    try {
        fs.writeFileSync(path.join(otherDir, 'rs256.pub'), foreignRsa.publicKey);
        fs.writeFileSync(path.join(otherDir, 'pq.pub'), foreignPq.publicKey);
        server({ LICENSE_JWKS_URL: JWKS_URL }, otherDir);
        assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), foreignRsa.publicKey, 'only the pinned key answers');
        assert.equal(await trustKeys.resolvePqKey(servedPq.kid), null);
    } finally {
        fs.rmSync(otherDir, { recursive: true, force: true });
    }

    // Keys written into the store by hand are no token and bring nothing.
    server({ LICENSE_JWKS_URL: JWKS_URL });
    config.set('beeflow_hub_signed_key_set', { token: keySetToken({ rsa: foreignRsa, pqPair: foreignPq }) });
    config.set('beeflow_hub_known_signing_keys', { [servedRsa.kid]: { pem: servedRsa.publicKey, lastUsedAt: new Date().toISOString() } });
    assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), pinnedRsa.publicKey);
});

test('a signed key set that is older than the kept one does not replace it', async () => {
    server({ LICENSE_JWKS_URL: JWKS_URL });
    const nowSeconds = Math.floor(clock / 1000);
    const newer = keySetToken({ revokedRsa: [servedRsa.kid], over: { iat: nowSeconds } });
    config.set('beeflow_hub_signed_key_set', { token: newer, storedAt: new Date().toISOString() });
    // The address answers with a set from an hour before, in which the key is not revoked yet.
    served[SIG_URL] = { format: 'bf-key-set-v1', token: keySetToken({ over: { iat: nowSeconds - 3600 } }) };

    assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), pinnedRsa.publicKey, 'the revocation of the kept set holds');
    await settled();
    assert.equal(config.get('beeflow_hub_signed_key_set').token, newer, 'the kept set stays');
    assert.equal(warnings.filter((line) => line.includes('older than the one this server keeps')).length, 1);
});

test('a kid the key set revokes gets no key: a served one, and a pinned one', async () => {
    server({ LICENSE_JWKS_URL: JWKS_URL });
    served = { [SIG_URL]: { token: keySetToken({ revokedRsa: [servedRsa.kid], revokedPq: [servedPq.kid] }) } };
    assert.equal(pemOf(await trustKeys.resolveRsaKey(servedRsa.kid)), pinnedRsa.publicKey, 'not the revoked key');
    assert.equal(await trustKeys.resolvePqKey(servedPq.kid), null);

    server({ LICENSE_JWKS_URL: JWKS_URL });
    served = { [SIG_URL]: { token: keySetToken({ revokedRsa: [pinnedRsa.kid], revokedPq: [pinnedPq.kid] }) } };
    assert.equal(await trustKeys.resolveRsaKey(pinnedRsa.kid), null);
    assert.equal(await trustKeys.resolvePqKey(pinnedPq.kid), null);
});

test('outside production the unsigned documents still count when no signed key set verifies', async () => {
    server({ NODE_ENV: 'development', LICENSE_JWKS_URL: JWKS_URL });
    served = {
        [JWKS_URL]: { keys: [foreignRsa.jwk()] },
        'https://license.example.test/v1/jwks-pq.json': { keys: [
            { kid: foreignPq.kid, alg: 'ML-DSA-87', use: 'sig', spki_pem: foreignPq.publicKey, status: 'active' },
            { kid: 'ffffffffffffffff', alg: 'ML-DSA-87', use: 'sig', spki_pem: servedPq.publicKey, status: 'active' },
        ] },
    };
    assert.equal(pemOf(await trustKeys.resolveRsaKey(foreignRsa.kid)), foreignRsa.publicKey);
    assert.equal(pemOf(await trustKeys.resolvePqKey(foreignPq.kid)), foreignPq.publicKey);
    assert.equal(await trustKeys.resolvePqKey('ffffffffffffffff'), null, 'a key under a kid that is not its own is not taken');
    assert.equal(warnings.filter((line) => line.includes('unsigned key set')).length, 1);
});

// ── Boot ────────────────────────────────────────────────────────────────────

test('boot in production drops what was remembered without a signature, and a kept key set that no longer verifies', async () => {
    server({ LICENSE_JWKS_URL: JWKS_URL });
    const good = { token: keySetToken(), storedAt: 'then' };
    config.set('beeflow_hub_known_signing_keys', { a: { pem: foreignRsa.publicKey }, b: { pem: servedRsa.publicKey } });
    config.set('beeflow_hub_signed_key_set', good);
    await trustKeys.start();
    assert.equal(config.has('beeflow_hub_known_signing_keys'), false);
    assert.deepEqual(config.get('beeflow_hub_signed_key_set'), good, 'a key set that verifies stays');

    config.set('beeflow_hub_signed_key_set', { token: keySetToken({ pqPair: foreignPq }) });
    await trustKeys.start();
    assert.equal(config.has('beeflow_hub_signed_key_set'), false);
});

test('boot in production without an RS256 key built in says so; boot outside production touches nothing', async () => {
    server({}, emptyDir);
    await trustKeys.start();
    assert.equal(warnings.filter((line) => line.includes('no RS256 licence key is built into this image')).length, 1);

    server({ NODE_ENV: 'development' });
    config.set('beeflow_hub_known_signing_keys', { a: { pem: foreignRsa.publicKey } });
    await trustKeys.start();
    assert.equal(config.has('beeflow_hub_known_signing_keys'), true);
});
