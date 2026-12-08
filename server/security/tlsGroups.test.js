/**
 * The outbound TLS key exchange groups (security/tlsGroups.mts): the default list puts the hybrid
 * post-quantum groups first, TLS_GROUPS replaces it, a group this OpenSSL does not know is left out
 * with one warning, the result is logged once, and boot sets it (not a require).
 *
 * Run: cd server && node --test security/tlsGroups.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const tls = require('node:tls');

const groups = require('./tlsGroups.mts');

const original = tls.DEFAULT_ECDH_CURVE;
afterEach(() => {
    groups.__resetForTests();
    tls.DEFAULT_ECDH_CURVE = original;
});

function recorder() {
    const lines = { info: [], warn: [] };
    return { lines, log: { info: (...a) => lines.info.push(a.join(' ')), warn: (...a) => lines.warn.push(a.join(' ')) } };
}

test('requiring the module leaves the default curve alone', () => {
    assert.equal(tls.DEFAULT_ECDH_CURVE, original);
});

test('the default list: the hybrid groups first, then P-384, X25519 and P-256', () => {
    assert.deepEqual(groups.parseGroups(groups.DEFAULT_TLS_GROUPS), ['X25519MLKEM768', 'SecP384r1MLKEM1024', 'P-384', 'X25519', 'P-256']);
});

test('without TLS_GROUPS the default list is set, as far as this OpenSSL knows it, and logged once with the OpenSSL version', () => {
    const { lines, log } = recorder();
    const result = groups.applyTlsGroups({ env: {}, log });
    // Node 24 ships OpenSSL 3.5, which knows every group of the default list.
    assert.deepEqual(result.groups, groups.parseGroups(groups.DEFAULT_TLS_GROUPS));
    assert.equal(tls.DEFAULT_ECDH_CURVE, groups.DEFAULT_TLS_GROUPS);
    assert.equal(lines.warn.length, 0);
    assert.equal(lines.info.length, 1);
    assert.ok(lines.info[0].includes(`OpenSSL ${process.versions.openssl}`));
    assert.ok(lines.info[0].includes(groups.DEFAULT_TLS_GROUPS));

    groups.applyTlsGroups({ env: { TLS_GROUPS: 'P-256' }, log });
    assert.equal(lines.info.length, 1, 'a second call logs nothing and changes nothing');
    assert.equal(tls.DEFAULT_ECDH_CURVE, groups.DEFAULT_TLS_GROUPS);
});

test('TLS_GROUPS replaces the list; an unknown group is left out with one warning', () => {
    const { lines, log } = recorder();
    const result = groups.applyTlsGroups({ env: { TLS_GROUPS: 'NoSuchGroup:P-384, X25519' }, log });
    assert.deepEqual(result.groups, ['P-384', 'X25519']);
    assert.deepEqual(result.unsupported, ['NoSuchGroup']);
    assert.equal(tls.DEFAULT_ECDH_CURVE, 'P-384:X25519');
    assert.equal(lines.warn.length, 1);
    assert.ok(lines.warn[0].includes('NoSuchGroup'));
    assert.ok(lines.info[0].includes('no hybrid post-quantum group'));
    // The value set works for a real context.
    assert.doesNotThrow(() => tls.createSecureContext({}));
});

test('an OpenSSL without the hybrid groups keeps the classical ones', () => {
    const { lines, log } = recorder();
    const fakeTls = {
        DEFAULT_ECDH_CURVE: 'auto',
        createSecureContext: (/** @type {{ ecdhCurve: string }} */ o) => {
            if (o.ecdhCurve.includes('MLKEM')) throw new Error('Failed to set ECDH curve');
            return /** @type {any} */ ({});
        },
    };
    const result = groups.applyTlsGroups({ env: {}, tls: /** @type {any} */ (fakeTls), log, opensslVersion: '3.0.13' });
    assert.deepEqual(result.groups, ['P-384', 'X25519', 'P-256']);
    assert.deepEqual(result.unsupported, ['X25519MLKEM768', 'SecP384r1MLKEM1024']);
    assert.equal(fakeTls.DEFAULT_ECDH_CURVE, 'P-384:X25519:P-256');
    assert.equal(lines.warn.length, 1);
    assert.ok(lines.info[0].includes('OpenSSL 3.0.13'));
});

test('no usable group at all keeps OpenSSL\'s default', () => {
    const { lines, log } = recorder();
    const result = groups.applyTlsGroups({ env: { TLS_GROUPS: 'Nope:AlsoNot' }, log });
    assert.deepEqual(result.groups, []);
    assert.equal(tls.DEFAULT_ECDH_CURVE, original);
    assert.equal(lines.warn.length, 1);
});

test('isHybridGroup knows the ML-KEM hybrids and nothing else', () => {
    for (const g of ['X25519MLKEM768', 'SecP384r1MLKEM1024', 'SecP256r1MLKEM768', 'X25519Kyber768Draft00']) assert.equal(groups.isHybridGroup(g), true, g);
    for (const g of ['X25519', 'P-384', 'secp384r1', '', null, undefined]) assert.equal(groups.isHybridGroup(g), false, String(g));
});

test('outboundGroups: what boot set, or the default list before boot', () => {
    assert.deepEqual(groups.outboundGroups(), groups.parseGroups(groups.DEFAULT_TLS_GROUPS));
    groups.applyTlsGroups({ env: { TLS_GROUPS: 'X25519MLKEM768:P-384' }, log: recorder().log });
    assert.deepEqual(groups.outboundGroups(), ['X25519MLKEM768', 'P-384']);
});
