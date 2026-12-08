'use strict';
// The key family a module signature is checked against: with
// MODULES_PUBLIC_KEY pinned that key is the only root (the licence chain and
// the JWKS play no part); without it the licence chain stays the root. On a
// release image (the marker its build writes) the setting is ignored, with one
// warning, whatever NODE_ENV says.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const packageState = require('./packageState');
const licenseVerify = require('../license/verify');
const pinnedKeys = require('../license/pinnedKeys.mts');
const log = require('../telemetry/log');
// The barrel wires the licence verifier in; here a stand-in is wired that
// answers the chain with a marker, so the fallback is visible without a
// database or a bundled key.
packageState.wireDeps({ licenseVerify: () => ({
    kidForPem: licenseVerify.kidForPem,
    modulePublicKeyOverride: licenseVerify.modulePublicKeyOverride,
    resolvePublicKeyByKid: async (/** @type {string} */ kid) => `chain:${kid}`,
}) });
const { _defaultPackageKeyResolver, pinnedModulePublicKey } = packageState;
const { kidForPem } = licenseVerify;

const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const KID = kidForPem(PEM);

// A checkout has no release marker; the tests name a path without one, so a
// stray marker in the working tree changes nothing here.
const markerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-release-'));
const releaseMarker = path.join(markerDir, '.release-image');
fs.writeFileSync(releaseMarker, 'release image\n');
const noMarker = path.join(markerDir, 'absent');
pinnedKeys.__resetPinnedForTests({ releaseMarker: noMarker });

const saved = { key: process.env.MODULES_PUBLIC_KEY, file: process.env.MODULES_PUBLIC_KEY_FILE, env: process.env.NODE_ENV };
test.afterEach(() => {
    if (saved.key === undefined) delete process.env.MODULES_PUBLIC_KEY; else process.env.MODULES_PUBLIC_KEY = saved.key;
    if (saved.file === undefined) delete process.env.MODULES_PUBLIC_KEY_FILE; else process.env.MODULES_PUBLIC_KEY_FILE = saved.file;
    if (saved.env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = saved.env;
    pinnedKeys.__resetPinnedForTests({ releaseMarker: noMarker });
});
test.after(() => {
    pinnedKeys.__resetPinnedForTests({ releaseMarker: null });
    fs.rmSync(markerDir, { recursive: true, force: true });
});

test('a pinned inline key is the only root: its own kid resolves, any other kid resolves to nothing', async () => {
    process.env.MODULES_PUBLIC_KEY = PEM.replace(/\n/g, '\\n');
    delete process.env.MODULES_PUBLIC_KEY_FILE;
    assert.equal(pinnedModulePublicKey(), PEM);
    assert.equal(await _defaultPackageKeyResolver(KID), PEM);
    assert.equal(await _defaultPackageKeyResolver(undefined), PEM);
    assert.equal(await _defaultPackageKeyResolver('0123456789abcdef'), null);
});

test('a pinned key file works the same way, and an unreadable path pins nothing', async () => {
    delete process.env.MODULES_PUBLIC_KEY;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-modkey-'));
    const file = path.join(dir, 'modules.pem');
    fs.writeFileSync(file, PEM);
    process.env.MODULES_PUBLIC_KEY_FILE = file;
    assert.equal(await _defaultPackageKeyResolver(KID), PEM);
    process.env.MODULES_PUBLIC_KEY_FILE = path.join(dir, 'missing.pem');
    assert.equal(pinnedModulePublicKey(), null);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('without a pinned key the resolver falls back to the licence chain', async () => {
    delete process.env.MODULES_PUBLIC_KEY;
    delete process.env.MODULES_PUBLIC_KEY_FILE;
    assert.equal(pinnedModulePublicKey(), null);
    assert.equal(await _defaultPackageKeyResolver('0123456789abcdef'), 'chain:0123456789abcdef');
});

test('a release image ignores a key given by setting, with one warning, even with NODE_ENV=development', async (t) => {
    process.env.NODE_ENV = 'development';
    process.env.MODULES_PUBLIC_KEY = PEM.replace(/\n/g, '\\n');
    delete process.env.MODULES_PUBLIC_KEY_FILE;
    pinnedKeys.__resetPinnedForTests({ releaseMarker });
    /** @type {string[]} */
    const warnings = [];
    t.mock.method(log, 'warn', (/** @type {unknown[]} */ ...args) => { warnings.push(args.join(' ')); });
    assert.equal(pinnedModulePublicKey(), null);
    assert.equal(await _defaultPackageKeyResolver(KID), `chain:${KID}`, 'the keys built into the image decide');
    assert.equal(await _defaultPackageKeyResolver('0123456789abcdef'), 'chain:0123456789abcdef');
    const ignored = warnings.filter((line) => line.includes('ignored'));
    assert.equal(ignored.length, 1, warnings.join('\n'));
    assert.ok(ignored[0].includes('MODULES_PUBLIC_KEY'));
});
