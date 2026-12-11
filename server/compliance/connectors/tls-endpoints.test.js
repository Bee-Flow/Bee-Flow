// @typecheck strict
'use strict';

/**
 * The TLS endpoint probe records what an A.8.24 auditor asks about a handshake:
 * the negotiated key exchange group, and the public key of the leaf and of each
 * CA certificate served. The handshake itself is a stand-in socket (a real one
 * needs a certificate with its private key); the certificates are real public
 * certificates, so the key types are read the way the probe reads a live one.
 *
 * Run: cd server && node --test compliance/connectors/tls-endpoints.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const connector = require('./tls-endpoints');
const { outboundGroups } = require('../../security/tlsGroups.mts');

// Self-signed public certificates (no private key anywhere): one on P-384, one on P-256.
const CERT_P384 = Buffer.from('MIIBnDCCASOgAwIBAgIUF0qiLHN3/xo9sAKsyJDfQL3RNRIwCgYIKoZIzj0EAwIwFTETMBEGA1UEAwwKdGVzdC1QLTM4NDAgFw0yNjEyMDgxNTU5NDVaGA8yMTI2MTExNDE1NTk0NVowFTETMBEGA1UEAwwKdGVzdC1QLTM4NDB2MBAGByqGSM49AgEGBSuBBAAiA2IABD7QeOq9qfT+pOhq2HEYLCX0t8hsSqEYVBNqgHHE7+VtryB8NRyRxWOJlIji83DOsfORnQMFcLLfoLwbL40wGVxvXd9MZODU5Bp8DVVrFKOcO0CgeeJU8OGcHHdesZBt7KMyMDAwHQYDVR0OBBYEFALPhrj4MSwt+FxO6J+BVX2hHlNgMA8GA1UdEwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDZwAwZAIwSM4FZxBfF8V+v5u8Ff/27c6A6josVCyyxvOW8+o4bE58kMH+yPyaoS27JeKQvF59AjBtIaYDTRpx2WA5sNvTDL6QmehxeUr/Aul8UvtAxd6VzV02/0ORPcMHYceATEKsRm0=', 'base64');
const CERT_P256 = Buffer.from('MIIBXzCCAQagAwIBAgIUal8AzNtC/4wbGgCGgU4yu5pEgMcwCgYIKoZIzj0EAwIwFTETMBEGA1UEAwwKdGVzdC1QLTI1NjAgFw0yNjEyMDgxNTU5NDVaGA8yMTI2MTExNDE1NTk0NVowFTETMBEGA1UEAwwKdGVzdC1QLTI1NjBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABF5DTz10pNv2P+IwgSS9JYkVwe9P9KEhQPELdTSAn2hDyQxUjf8/b61VYVDxXBedEoT1lHSY1/UE5HBFzWJ+lrOjMjAwMB0GA1UdDgQWBBRyJ3x6O55QbLlLwxVue/oQblPWNTAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0cAMEQCICzcRhWY6wLFlG/tbTLFRRpyTjz6WPkOo32d52etWjSxAiAqpigrUCTDV1RTKadjiC7ZOUBqJgeytkAD9lBSeGvEIQ==', 'base64');

/**
 * A handshake that finished with this group, leaf and CA.
 * @param {{ group: { type: string, name: string } | null, leafRaw: Buffer, caRaw?: Buffer }} shape
 */
function fakeConnect(shape) {
    /** @type {any[]} */
    const calls = [];
    const leaf = { subject: { CN: 'leaf' }, issuer: { O: 'Test CA' }, raw: shape.leafRaw, fingerprint256: 'leaf', valid_to: 'Jan 1 00:00:00 2100 GMT', issuerCertificate: /** @type {any} */ (null) };
    if (shape.caRaw) {
        const ca = { subject: { CN: 'Test CA' }, raw: shape.caRaw, fingerprint256: 'ca', issuerCertificate: /** @type {any} */ (null) };
        ca.issuerCertificate = ca; // a root names itself as its issuer
        leaf.issuerCertificate = ca;
    } else {
        leaf.issuerCertificate = leaf;
    }
    const connect = (/** @type {any} */ options, /** @type {() => void} */ onSecure) => {
        calls.push(options);
        const socket = Object.assign(new EventEmitter(), {
            authorized: true,
            getPeerCertificate: () => leaf,
            getProtocol: () => 'TLSv1.3',
            getEphemeralKeyInfo: () => shape.group,
            end() {},
            destroy() {},
        });
        setImmediate(onSecure);
        return socket;
    };
    return { connect: /** @type {any} */ (connect), calls };
}

test('the probe offers the server\'s outbound groups, hybrid first', async () => {
    const { connect, calls } = fakeConnect({ group: { type: 'TLSGroup', name: 'X25519MLKEM768' }, leafRaw: CERT_P384 });
    await connector._probe('example.org', 443, 1000, { connect });
    assert.equal(calls[0].ecdhCurve, outboundGroups().join(':'));
    assert.ok(calls[0].ecdhCurve.startsWith('X25519MLKEM768'));
});

test('a hybrid handshake records the group, and the leaf and CA key types', async () => {
    const { connect } = fakeConnect({ group: { type: 'TLSGroup', name: 'SecP384r1MLKEM1024' }, leafRaw: CERT_P384, caRaw: CERT_P256 });
    const result = await connector._probe('example.org', 443, 1000, { connect });
    assert.equal(result.group, 'SecP384r1MLKEM1024');
    assert.deepEqual(result.leaf_key, { type: 'ec', curve: 'P-384', bits: null });
    assert.deepEqual(result.ca_keys, [{ subject: 'Test CA', type: 'ec', curve: 'P-256', bits: null }]);
    assert.equal(result.protocol, 'TLSv1.3');
    assert.equal(result.issuer, 'Test CA');
});

test('a classical handshake records the curve under its NIST name; a self-signed leaf has no CA', async () => {
    const { connect } = fakeConnect({ group: { type: 'ECDH', name: 'secp384r1' }, leafRaw: CERT_P256 });
    const result = await connector._probe('example.org', 443, 1000, { connect });
    assert.equal(result.group, 'P-384');
    assert.deepEqual(result.leaf_key, { type: 'ec', curve: 'P-256', bits: null });
    assert.deepEqual(result.ca_keys, []);
});

test('a handshake without key exchange info records no group', async () => {
    const { connect } = fakeConnect({ group: null, leafRaw: CERT_P384 });
    assert.equal((await connector._probe('example.org', 443, 1000, { connect })).group, null);
});
