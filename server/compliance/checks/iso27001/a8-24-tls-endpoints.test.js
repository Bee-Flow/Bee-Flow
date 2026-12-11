// @typecheck strict
'use strict';

/**
 * ISO 27001 A.8.24, TLS on public endpoints: besides expiry and protocol, the
 * check warns when an endpoint settled on a classical key exchange although
 * the probe offered the hybrid post-quantum groups, and when the leaf or a CA
 * certificate is on P-256. A snapshot from before the connector recorded the
 * group is not flagged for it.
 *
 * Run: cd server && node --test compliance/checks/iso27001/a8-24-tls-endpoints.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const isoEvidenceStore = require('../../../stores/isoEvidenceStore');
const check = require('./a8-24-tls-endpoints');

const saved = { getConfig: isoEvidenceStore.getConfig, listLatestSnapshots: isoEvidenceStore.listLatestSnapshots };
afterEach(() => Object.assign(isoEvidenceStore, saved));

const P384 = { type: 'ec', curve: 'P-384', bits: null };
const P256 = { type: 'ec', curve: 'P-256', bits: null };
const RSA3072 = { type: 'rsa', curve: null, bits: 3072 };

/** @param {Array<Record<string, unknown>>} payloads */
async function evaluate(payloads) {
    isoEvidenceStore.getConfig = async () => ({ enabled: true, settings: {} });
    isoEvidenceStore.listLatestSnapshots = async () => payloads.map((payload) => ({ payload }));
    return check.evaluate('org1');
}

/** @param {Record<string, unknown>} extra */
const endpoint = (extra) => ({ host: 'app.example.org', reachable: true, protocol: 'TLSv1.3', days_remaining: 120, authorized: true, ...extra });

test('a hybrid group with P-384 and RSA-3072 certificates passes', async () => {
    const result = await evaluate([endpoint({ group: 'X25519MLKEM768', leaf_key: P384, ca_keys: [{ subject: 'CA', ...RSA3072 }] })]);
    assert.equal(result.status, 'pass', result.details);
    assert.equal(result.evidence.no_hybrid_group, 0);
    assert.equal(result.evidence.p256_certificates, 0);
    assert.match(result.details, /hybrid post-quantum/);
});

test('a classical group is flagged', async () => {
    const result = await evaluate([endpoint({ group: 'X25519', leaf_key: P384, ca_keys: [] })]);
    assert.equal(result.status, 'warn');
    assert.equal(result.evidence.no_hybrid_group, 1);
    assert.match(result.details, /no hybrid post-quantum key exchange .* on app\.example\.org \(X25519\)/);
});

test('a handshake without a group (RSA key exchange) is flagged as no hybrid', async () => {
    const result = await evaluate([endpoint({ group: null, protocol: 'TLSv1.2', leaf_key: RSA3072, ca_keys: [] })]);
    assert.equal(result.status, 'warn');
    assert.match(result.details, /\(none\)/);
});

test('a P-256 leaf is flagged', async () => {
    const result = await evaluate([endpoint({ group: 'SecP384r1MLKEM1024', leaf_key: P256, ca_keys: [] })]);
    assert.equal(result.status, 'warn');
    assert.equal(result.evidence.p256_certificates, 1);
    assert.match(result.details, /P-256 certificate in the chain of app\.example\.org; use P-384 or RSA-3072/);
});

test('a P-256 CA under a P-384 leaf is flagged', async () => {
    const result = await evaluate([endpoint({ group: 'X25519MLKEM768', leaf_key: P384, ca_keys: [{ subject: 'CA', ...P256 }] })]);
    assert.equal(result.status, 'warn');
    assert.equal(result.evidence.p256_certificates, 1);
});

test('a snapshot from before the group was recorded is not flagged for it', async () => {
    const result = await evaluate([endpoint({})]);
    assert.equal(result.status, 'pass', result.details);
    assert.doesNotMatch(result.details, /hybrid/);
});

test('an expired certificate still fails, whatever the group', async () => {
    const result = await evaluate([endpoint({ days_remaining: -1, group: 'X25519', leaf_key: P256, ca_keys: [] })]);
    assert.equal(result.status, 'fail');
});
