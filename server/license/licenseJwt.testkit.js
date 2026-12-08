// @typecheck
'use strict';

/**
 * Licence JWTs for tests: an RS256 key pair generated per process, a signer,
 * and a second key pair whose tokens the first public key must refuse.
 *
 *   const { publicKey, sign, signWithOtherKey, claims } = require('./licenseJwt.testkit');
 *   verify._setPublicKeyForTesting(publicKey);
 *   const token = sign(claims({ license_id: 'lic_1' }));
 *
 * And the same with the second, post-quantum signature (bf-pqs-v1, pqs.mts):
 *
 *   verify._setPqPublicKeysForTesting([pq().publicKey]);
 *   const token = signHybrid(claims({ license_id: 'lic_1' }));
 */

const crypto = require('node:crypto');
const { EXPECTED_ISSUER } = require('./verify');
const { pqMessage, pqKid, PQ_ALG, PQ_KEY_TYPE, PQS_VERSION } = require('./pqs.mts');

function keyPair() {
    return crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
}

const main = keyPair();
const other = keyPair();

/** @param {string | Buffer} buf */
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

/**
 * @param {Record<string, unknown>} payload
 * @param {string} privateKey
 * @param {Record<string, unknown>} [header]
 */
function signWith(payload, privateKey, header = { alg: 'RS256', typ: 'JWT' }) {
    const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING });
    return `${signingInput}.${b64url(sig)}`;
}

/** @typedef {{ privateKey: crypto.KeyObject, publicKey: string, kid: string }} PqPair  `publicKey` is the SPKI PEM */
/** A fresh ML-DSA-87 key pair. @returns {PqPair} */
function pqKeyPair() {
    // The Node type definitions do not list ML-DSA yet; the result has the shape of any other pair.
    const pair = crypto.generateKeyPairSync(/** @type {'ed25519'} */ (/** @type {unknown} */ (PQ_KEY_TYPE)));
    return { privateKey: pair.privateKey, publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(), kid: pqKid(pair.publicKey) };
}
/** @type {PqPair | null} */
let mainPq = null;
/** The testkit's own ML-DSA-87 pair, made when first asked for. */
const pq = () => (mainPq ??= pqKeyPair());

/**
 * A token with both signatures, in the bf-pqs-v1 order: the pqs claim over the header segment and
 * the payload without it, then RS256 over the payload that holds it.
 * @param {Record<string, unknown>} payload
 * @param {{ privateKey?: string, pqPair?: PqPair, header?: Record<string, unknown>, pqs?: Record<string, unknown> }} [opts]
 *   `pqs` overrides fields of the claim after signing (a wrong version, another kid)
 */
function signHybrid(payload, { privateKey = main.privateKey, pqPair = pq(), header = { alg: 'RS256', typ: 'JWT' }, pqs = {} } = {}) {
    const sig = crypto.sign(null, pqMessage(b64url(JSON.stringify(header)), payload), pqPair.privateKey);
    const claim = { v: PQS_VERSION, alg: PQ_ALG, kid: pqPair.kid, sig: b64url(sig), ...pqs };
    return signWith({ ...payload, pqs: claim }, privateKey, header);
}

/** A token the testkit's public key accepts. @param {Record<string, unknown>} payload */
const sign = (payload) => signWith(payload, main.privateKey);
/** A well-formed token signed by a key nobody trusts. @param {Record<string, unknown>} payload */
const signWithOtherKey = (payload) => signWith(payload, other.privateKey);

/**
 * Valid licence claims for an hour from now, overridable per field.
 * @param {Record<string, unknown>} [over]
 */
function claims(over = {}) {
    const now = Math.floor(Date.now() / 1000);
    return { iss: EXPECTED_ISSUER, sub: 'org-a', tier: 'enterprise', license_id: 'lic_test', iat: now - 10, exp: now + 3600, ...over };
}

module.exports = { publicKey: main.publicKey, privateKey: main.privateKey, sign, signWith, signWithOtherKey, signHybrid, pq, pqKeyPair, claims };
