// @typecheck strict
/**
 * License JWT Verification
 *
 * Verifies RS256-signed license tokens issued by license.beeflow.nl.
 * Implemented with Node's built-in `crypto` (no external JWT lib) so we
 * don't add a dependency for one signature scheme.
 *
 * Trust model (trustKeys.mts):
 *   - On a release image the trust keys are the files in `license/trust/`,
 *     built into the image. `LICENSE_PUBLIC_KEY` / `LICENSE_PUBLIC_KEY_FILE`
 *     name a key for development only and are ignored on a release image (the
 *     image's marker, or NODE_ENV=production: pinnedKeys.mts `pinnedOnly`).
 *   - A token also carries a second, post-quantum signature (pqs.mts): one
 *     that is there and wrong is refused, one that is missing is accepted
 *     only while the crypto transition window is open (pqsPolicy.mts).
 *
 * Full-tier guard:
 *   The token's `tier` claim MUST be backed by an issuer string we expect.
 *   Even though RS256 alone is sufficient (you can't forge without the
 *   private key), we double-lock so a leaked Pro/Enterprise signing key
 *   can't issue Full licenses without also matching the internal issuer.
 */

const crypto = require('crypto');
const { isValidTier, TIER_HIERARCHY } = require('./tiers');
const log = require('../telemetry/log');
const trustKeys = require('./trustKeys.mts');
const { enforcePqs } = require('./pqsPolicy.mts');

const EXPECTED_ISSUER = 'license.beeflow.nl';
const FULL_TIER_ISSUER = 'license.beeflow.nl/internal';
const ALG = 'RS256';

const JWKS_URL = process.env.LICENSE_JWKS_URL || '';
// The JWKS is how the trust root rotates, so it travels over TLS only: a key set read over plain
// http is whatever the network put there. A release image refuses such a URL; elsewhere it is a warning.
if (JWKS_URL && !/^https:\/\//i.test(JWKS_URL)) {
    if (trustKeys.pinnedOnly()) throw new Error('LICENSE_JWKS_URL must be an https:// URL (the key set is the licence trust root)');
    log.warn(`[License Verify] LICENSE_JWKS_URL is not https (${JWKS_URL.split('/')[0]}//…): accepted outside a release image only`);
}

/**
 * The key a token without a kid is verified against, as `{ key: <PEM>, source }`. Which keys a
 * server trusts is trustKeys.mts: on a release image the keys built into it, elsewhere a key
 * given by setting first.
 */
const loadPublicKey = trustKeys.loadPublicKey;
const kidForPem = trustKeys.kidForPem;

/**
 * @param {string} str
 */
function base64UrlDecode(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    return Buffer.from(str, 'base64');
}

/**
 * @param {unknown} token
 */
function decodeJwtUnverified(token) {
    if (typeof token !== 'string') throw new Error('Token must be a string');
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Malformed JWT');
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
    return { header, payload, parts };
}

/**
 * Verify the JWT signature and required claims.
 * @returns {Promise<OneOf<{ valid: true, payload: Record<string, unknown> & { exp: number } }, { valid: false, error: string }>>}  a valid payload has passed the `typeof payload.exp === 'number'` check
 *
 * Key resolution: the key the header's `kid` names (a pinned key, then the
 * licence server's signed key set), else the first pinned key.
 * @param {string | undefined} token
 * @param {{ now?: number, publicKeyOverride?: string | crypto.KeyObject | null,
 *   pqKeyResolver?: import('./pqs.mts').PqKeyResolver | null }} [opts]  `pqKeyResolver` answers the
 *   ML-DSA-87 key for a kid; without it the pinned keys and the signed key set are asked
 */
async function verifyToken(token, { now = Math.floor(Date.now() / 1000), publicKeyOverride = null, pqKeyResolver = null } = {}) {
    let decoded;
    try {
        decoded = decodeJwtUnverified(token);
    } catch (e) {
        return { valid: false, error: `decode_failed: ${/** @type {Error} */ (e).message}` };
    }

    const { header, payload, parts } = decoded;
    // Both segments are JSON of the caller's making; `null` or a bare number parses and has no claims to read.
    if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') return { valid: false, error: 'decode_failed: Malformed JWT' };

    if (header.alg !== ALG) {
        return { valid: false, error: `unexpected_alg: ${header.alg}` };
    }
    if (header.typ && header.typ !== 'JWT') {
        return { valid: false, error: `unexpected_typ: ${header.typ}` };
    }

    const publicKey = publicKeyOverride || await trustKeys.resolveRsaKey(header.kid);
    if (!publicKey) {
        return { valid: false, error: 'no_public_key_configured' };
    }

    const signingInput = `${parts[0]}.${parts[1]}`;
    const signature = base64UrlDecode(parts[2]);
    let sigOk = false;
    try {
        sigOk = crypto.verify(
            'RSA-SHA256',
            Buffer.from(signingInput),
            /** @type {crypto.VerifyKeyObjectInput | crypto.VerifyPublicKeyInput} */ ({ key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }),
            signature
        );
    } catch (e) {
        return { valid: false, error: `signature_check_failed: ${/** @type {Error} */ (e).message}` };
    }
    if (!sigOk) return { valid: false, error: 'invalid_signature' };

    // The second signature. A licence is verified when it is activated or renewed, so it is new.
    const pqs = await verifyPqs({ headerSegment: parts[0], payload, what: 'licence', resolveKey: pqKeyResolver });
    if (!pqs.ok) return { valid: false, error: pqs.error || 'pqs_required' };

    // Required claims
    if (typeof payload.iss !== 'string') return { valid: false, error: 'missing_iss' };
    if (!isExpectedIssuer(payload.iss)) return { valid: false, error: `untrusted_issuer: ${payload.iss}` };
    if (typeof payload.tier !== 'string' || !isValidTier(payload.tier)) {
        return { valid: false, error: `invalid_tier: ${payload.tier}` };
    }
    if (typeof payload.license_id !== 'string' || !payload.license_id) {
        return { valid: false, error: 'missing_license_id' };
    }
    if (typeof payload.exp !== 'number') return { valid: false, error: 'missing_exp' };
    if (payload.exp <= now) return { valid: false, error: 'token_expired' };
    if (typeof payload.nbf === 'number' && payload.nbf > now + 60) {
        return { valid: false, error: 'token_not_yet_valid' };
    }

    // Hard lock: 'full' tier requires internal issuer.
    if (payload.tier === 'full' && !isFullTierIssuer(payload.iss)) {
        return { valid: false, error: 'full_tier_requires_internal_issuer' };
    }

    return { valid: true, payload };
}

/**
 * @param {string} iss
 */
function isExpectedIssuer(iss) {
    return iss === EXPECTED_ISSUER || iss === FULL_TIER_ISSUER;
}

/**
 * @param {string} iss
 */
function isFullTierIssuer(iss) {
    return iss === FULL_TIER_ISSUER;
}

/**
 * For tests: the RS256 key to trust instead of a key given by setting. Pass null to clear.
 * @param {string | null} pem
 */
function _setPublicKeyForTesting(pem) {
    trustKeys.__setRsaKeyForTests(pem);
}

/**
 * For tests: the ML-DSA-87 keys (SPKI PEM) to trust instead of a key given by setting. Pass null to clear.
 * @param {string[] | null} pems
 */
function _setPqPublicKeysForTesting(pems) {
    trustKeys.__setPqKeysForTests(pems);
}

// ── Reusable primitives for other RS256-signed token schemes ─────────────
// These are ADDITIVE exports so sibling verifiers (e.g. the module-grant
// verifier in ../modules/entitlements.js) don't fork this file's crypto.

/**
 * The RS256 public key for a `kid`: a pinned key, then the licence server's
 * signed key set (the one just fetched, or the last one accepted), else the
 * first pinned key (signature verification fails later if it mismatches).
 * @returns {Promise<crypto.KeyObject | string | null>}
 * @param {string | number} kid
 */
function resolvePublicKeyByKid(kid) {
    return trustKeys.resolveRsaKey(kid);
}

/**
 * The ML-DSA-87 public key for a `kid`: a pinned key, then the signed key set. Null when nobody holds it.
 * @returns {Promise<crypto.KeyObject | null>}
 * @param {string} kid
 */
function resolvePqKeyByKid(kid) {
    return trustKeys.resolvePqKey(kid);
}

/**
 * The second signature of a token whose RS256 signature verified, under the
 * policy of pqsPolicy.mts. Sibling verifiers (module grants, module packages)
 * call this so the policy lives in one place.
 * @param {{ headerSegment: string, payload: unknown, what: string, mode?: import('./pqsPolicy.mts').PqsMode,
 *   resolveKey?: import('./pqs.mts').PqKeyResolver | null }} input  `resolveKey` defaults to resolvePqKeyByKid
 * @returns {Promise<import('./pqsPolicy.mts').PqsVerdict>}
 */
function verifyPqs({ headerSegment, payload, what, mode = 'new', resolveKey = null }) {
    return enforcePqs({ headerSegment, payload, what, mode, resolveKey: resolveKey || resolvePqKeyByKid });
}

/**
 * Verify a compact-JWS RS256 signature over `signingInput` (the
 * "<header>.<payload>" string) given a base64url-encoded signature and a
 * public key. Reuses this module's base64UrlDecode + RSA-PKCS1 check so the
 * crypto lives in exactly one place. Never throws.
 * @returns {boolean}
 * @param {string} signingInput
 * @param {string} signatureB64url
 * @param {string | crypto.KeyObject | Buffer<ArrayBufferLike> | null | undefined} publicKey  no key (null) verifies nothing
 */
function verifyCompactRs256(signingInput, signatureB64url, publicKey) {
    if (!publicKey) return false;
    try {
        return crypto.verify(
            'RSA-SHA256',
            Buffer.from(signingInput),
            /** @type {crypto.VerifyKeyObjectInput | crypto.VerifyPublicKeyInput} */ ({ key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }),
            base64UrlDecode(signatureB64url)
        );
    } catch (e) {
        return false;
    }
}

module.exports = {
    verifyToken,
    decodeJwtUnverified,
    isExpectedIssuer,
    isFullTierIssuer,
    loadPublicKey,
    EXPECTED_ISSUER,
    FULL_TIER_ISSUER,
    TIER_HIERARCHY,
    _setPublicKeyForTesting, _setPqPublicKeysForTesting, _writeKnownKeys: trustKeys.writeKnownKeys,
    // Additive reuse primitives (see block above):
    base64UrlDecode,
    resolvePublicKeyByKid,
    resolvePqKeyByKid,
    verifyPqs,
    kidForPem,
    verifyCompactRs256,
    // The RS256 key a development server is given for module packages (null on a release image).
    modulePublicKeyOverride: trustKeys.modulePublicKeyOverride,
};

/**
 * The signed claims of a license JWT.
 * @typedef {{ sub?: string, iss?: string, iat?: number, exp?: number, license_id?: string, tier?: string,
 *   billing_interval?: string, features?: string[], limits?: Record<string, unknown>, max_seats?: number,
 *   branding?: Record<string, unknown>, refresh_required_after?: string,
 *   metadata?: Record<string, unknown> }} LicensePayload
 */
