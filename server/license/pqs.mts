/**
 * bf-pqs-v1: the second signature inside a licence, a module grant and a module package.
 *
 * A token stays a compact RS256 JWS `H.P.S`. Its payload carries one extra claim,
 * `pqs: { v: 1, alg: 'ML-DSA-87', kid, sig }`, and the RS256 signature covers the payload
 * including that claim. The ML-DSA-87 signature (FIPS 204, pure mode, empty context) is over
 *
 *   M = "bf-pqs-v1." || H || "." || base64url(canonicalJson(payload without pqs))
 *
 * where H is the header segment exactly as it stands in the token. The kid of an ML-DSA-87 key
 * is the first 16 hex characters of sha256 over its SPKI DER.
 *
 * The licence server implements the same contract; both sides test against the same vectors
 * (pqs.vectors.json here). This file is the format and the arithmetic only: which keys are
 * trusted is trustKeys.mts, and what a missing signature means is pqsPolicy.mts.
 */

import crypto from 'node:crypto';
import type { KeyObject } from 'node:crypto';

export const PQS_VERSION = 1;
export const PQ_ALG = 'ML-DSA-87';
export const PQ_KEY_TYPE = 'ml-dsa-87';
const DOMAIN = 'bf-pqs-v1.';
/** An ML-DSA-87 signature is 4627 bytes, 6170 base64url characters; nothing longer is looked at. */
const MAX_SIG_CHARS = 8192;
const B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export type JsonObject = Record<string, unknown>;

/**
 * Deterministic JSON: object keys sorted by UTF-16 code unit (the default sort), at every depth;
 * arrays keep their order; no whitespace; undefined values are dropped and numbers are written as
 * JSON.stringify writes them. Written out by hand: an object iterates integer-like keys ("9",
 * "10") in numeric order whatever the insertion order, so rebuilding sorted objects does not sort.
 */
export function canonicalJson(value: unknown): string | undefined {
    let v = value;
    if (v !== null && typeof v === 'object' && typeof (v as { toJSON?: unknown }).toJSON === 'function') {
        v = (v as { toJSON: () => unknown }).toJSON();
    }
    if (v === null || typeof v !== 'object') return JSON.stringify(v) as string | undefined;
    if (Array.isArray(v)) {
        return `[${v.map((item) => canonicalJson(item) ?? 'null').join(',')}]`;
    }
    const parts: string[] = [];
    const obj = v as JsonObject;
    for (const key of Object.keys(obj).sort()) {
        const text = canonicalJson(obj[key]);
        if (text === undefined) continue;
        parts.push(`${JSON.stringify(key)}:${text}`);
    }
    return `{${parts.join(',')}}`;
}

/** The payload without its `pqs` claim: what the ML-DSA-87 signature covers. */
export function withoutPqs(payload: JsonObject): JsonObject {
    const { pqs: _pqs, ...rest } = payload;
    return rest;
}

/** The exact bytes ML-DSA-87 signs for a token whose header segment is `headerSegment`. */
export function pqMessage(headerSegment: string, payload: JsonObject): Buffer {
    const canon = canonicalJson(withoutPqs(payload)) ?? 'null';
    return Buffer.from(`${DOMAIN}${headerSegment}.${Buffer.from(canon, 'utf8').toString('base64url')}`, 'utf8');
}

/** The kid of an ML-DSA-87 public key: sha256 over its SPKI DER, first 16 hex characters. */
export function pqKid(publicKey: KeyObject): string {
    const der = publicKey.export({ type: 'spki', format: 'der' });
    return crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
}

/** An ML-DSA-87 public key from its SPKI PEM, with its kid. Throws on any other key. */
export function pqPublicKeyFromPem(pem: string): { key: KeyObject; kid: string } {
    const key = crypto.createPublicKey(pem);
    if (String(key.asymmetricKeyType) !== PQ_KEY_TYPE) throw new Error(`not an ${PQ_ALG} public key`);
    return { key, kid: pqKid(key) };
}

function isBase64Url(text: string): boolean {
    if (text.length === 0 || text.length > MAX_SIG_CHARS) return false;
    for (const ch of text) if (!B64URL_CHARS.includes(ch)) return false;
    return true;
}

export type PqsInvalid = 'pqs_malformed' | 'pqs_bad_version' | 'pqs_bad_alg' | 'pqs_bad_signature';
export type PqsCheck =
    | { status: 'missing' }
    | { status: 'unknown_kid'; kid: string }
    | { status: 'valid'; kid: string }
    | { status: 'invalid'; error: PqsInvalid };

export type PqKeyResolver = (kid: string) => KeyObject | string | null | undefined | Promise<KeyObject | string | null | undefined>;

/** The claim's own shape: what is wrong with it, or its kid and signature. */
function readClaim(pqs: unknown): { error: PqsInvalid } | { kid: string; sig: string } {
    if (!pqs || typeof pqs !== 'object' || Array.isArray(pqs)) return { error: 'pqs_malformed' };
    const claim = pqs as JsonObject;
    if (claim.v !== PQS_VERSION) return { error: 'pqs_bad_version' };
    if (claim.alg !== PQ_ALG) return { error: 'pqs_bad_alg' };
    if (typeof claim.kid !== 'string' || !claim.kid) return { error: 'pqs_malformed' };
    if (typeof claim.sig !== 'string' || !isBase64Url(claim.sig)) return { error: 'pqs_malformed' };
    return { kid: claim.kid, sig: claim.sig };
}

async function keyFor(kid: string, resolveKey: PqKeyResolver | null | undefined): Promise<KeyObject | string | null> {
    if (!resolveKey) return null;
    try {
        return (await resolveKey(kid)) ?? null;
    } catch {
        return null;
    }
}

function signatureVerifies(key: KeyObject | string, headerSegment: string, payload: JsonObject, sig: string): boolean {
    try {
        const keyObject = typeof key === 'string' ? crypto.createPublicKey(key) : key;
        return String(keyObject.asymmetricKeyType) === PQ_KEY_TYPE
            && crypto.verify(null, pqMessage(headerSegment, payload), keyObject, Buffer.from(sig, 'base64url'));
    } catch {
        return false;
    }
}

/**
 * Check the `pqs` claim of a token whose RS256 signature already verified.
 *
 *   missing       there is no claim (a token from before the second signature)
 *   unknown_kid   a well-formed claim, and no key for its kid
 *   valid
 *   invalid       a claim that is there and wrong: a failure whatever the policy says
 *
 * @param headerSegment the token's own first segment, as it stands
 * @param payload the parsed payload, with `pqs`
 * @param resolveKey the ML-DSA-87 public key for a kid, or nothing
 */
export async function checkPqs(headerSegment: string, payload: unknown, resolveKey: PqKeyResolver | null | undefined): Promise<PqsCheck> {
    if (!payload || typeof payload !== 'object' || !Object.hasOwn(payload, 'pqs')) return { status: 'missing' };
    const claim = readClaim((payload as JsonObject).pqs);
    if ('error' in claim) return { status: 'invalid', error: claim.error };

    const key = await keyFor(claim.kid, resolveKey);
    if (!key) return { status: 'unknown_kid', kid: claim.kid };

    return signatureVerifies(key, headerSegment, payload as JsonObject, claim.sig)
        ? { status: 'valid', kid: claim.kid }
        : { status: 'invalid', error: 'pqs_bad_signature' };
}
