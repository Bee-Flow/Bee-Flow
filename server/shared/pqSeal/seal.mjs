// @typecheck strict
/**
 * Transport seal v1: one request body sealed to the server's public key, and the answer sealed
 * back under a key only that request's sender can derive. It lies inside TLS and does not
 * replace it: what it adds is that a recorded exchange stays closed to someone who later breaks
 * the key agreement of that TLS session.
 *
 *   KEM       QSF(ML-KEM-1024, P-384) from @noble/post-quantum (a hybrid: both have to fall)
 *   keys      HKDF-SHA384(sharedSecret, salt = SHA-384(kemCiphertext), info) -> 32 bytes, one
 *             for the request and one for the answer, both bound to the route id
 *   cipher    AES-256-GCM, 12-byte nonce, 16-byte tag, the route id and the key id as
 *             authenticated data
 *
 * Request on the wire:  { pq: 'v1', kid, enc, iv, ct }   plaintext { ts, body }
 * Answer on the wire:   { pq: 'v1', iv, ct }             plaintext { status, body }
 * (enc, iv, ct: base64url without padding; ct ends in the tag.)
 *
 * The same file runs on the server, in the browser and on the phone (scripts/shared-mirror
 * .manifest.json copies it), so nothing here touches Node or the DOM. Randomness is the one
 * thing taken from the platform, and every function that needs it takes `randomBytes` so a test
 * can make the output repeatable (vectors.json).
 */

import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes as platformRandomBytes } from '@noble/ciphers/utils.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha384 } from '@noble/hashes/sha2.js';
import { QSF_ml_kem1024_p384 as KEM } from '@noble/post-quantum/hybrid.js';

import { b64uDecode, b64uEncode, fromUtf8, hex, utf8 } from './codec.mjs';
import { ROUTE_ID_SHAPE } from './routes.mjs';

export const PQ_SEAL_VERSION = 'v1';
export const PQ_SEAL_ALG = 'QSF-ML-KEM-1024-P-384';

/** Byte lengths of everything that has one. */
export const PQ_SEAL_LENGTHS = Object.freeze({
    seed: 32,
    publicKey: 1617,
    secretKey: 32,
    kemCiphertext: 1617,
    kemRandom: 104,
    iv: 12,
    tag: 16,
    aesKey: 32,
});

const LABEL = 'bf-pqseal-v1';
const KID_LENGTH = 16;
const HEX_DIGITS = '0123456789abcdef';

/**
 * @typedef {(length: number) => Uint8Array} RandomBytes
 * @typedef {{ kid: string, publicKey: Uint8Array, secretKey: Uint8Array }} PqSealKeyPair
 * @typedef {{ pq: 'v1', kid: string, enc: string, iv: string, ct: string }} SealedRequest
 * @typedef {{ pq: 'v1', iv: string, ct: string }} SealedResponse
 * @typedef {'bad_format' | 'bad_key' | 'bad_route' | 'auth_failed'} PqSealErrorCode
 */

/** Why a seal could not be made or opened; `code` is one of PqSealErrorCode. */
export class PqSealError extends Error {
    /** @param {PqSealErrorCode} code @param {string} message */
    constructor(code, message) {
        super(message);
        this.name = 'PqSealError';
        /** @type {PqSealErrorCode} */
        this.code = code;
    }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Does this body claim to be sealed (whatever the version, however complete)? The server opens
 * such a body or refuses it; it never treats it as an ordinary body.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function hasSealMarker(value) {
    return isRecord(value) && Object.hasOwn(value, 'pq');
}

/**
 * @param {unknown} value
 * @returns {value is SealedRequest}
 */
export function isSealedRequest(value) {
    return isRecord(value) && value.pq === PQ_SEAL_VERSION && typeof value.kid === 'string'
        && typeof value.enc === 'string' && typeof value.iv === 'string' && typeof value.ct === 'string';
}

/**
 * @param {unknown} value
 * @returns {value is SealedResponse}
 */
export function isSealedResponse(value) {
    return isRecord(value) && value.pq === PQ_SEAL_VERSION && typeof value.iv === 'string' && typeof value.ct === 'string';
}

/**
 * Is this text a key id: 16 lower-case hex characters? Plain character checks, no pattern: it
 * reads text straight from a request.
 * @param {unknown} text
 * @returns {text is string}
 */
export function isKid(text) {
    if (typeof text !== 'string' || text.length !== KID_LENGTH) return false;
    for (let i = 0; i < text.length; i++) if (!HEX_DIGITS.includes(text[i])) return false;
    return true;
}

/**
 * @param {unknown} publicKey
 * @returns {Uint8Array}
 */
function checkedPublicKey(publicKey) {
    if (!(publicKey instanceof Uint8Array) || publicKey.length !== PQ_SEAL_LENGTHS.publicKey) {
        throw new PqSealError('bad_key', 'not a transport seal public key');
    }
    return publicKey;
}

/**
 * The id of a public key: the first 16 hex characters of its SHA-384.
 * @param {Uint8Array} publicKey
 * @returns {string}
 */
export function kidOf(publicKey) {
    return hex(sha384(checkedPublicKey(publicKey))).slice(0, KID_LENGTH);
}

/**
 * A new key pair. `seed` (32 bytes) makes it repeatable; without one it comes from `randomBytes`.
 * The secret key IS the seed: 32 bytes the KEM expands on every use.
 * @param {{ seed?: Uint8Array, randomBytes?: RandomBytes }} [options]
 * @returns {PqSealKeyPair}
 */
export function generateKeyPair({ seed, randomBytes = platformRandomBytes } = {}) {
    const material = seed ?? randomBytes(PQ_SEAL_LENGTHS.seed);
    if (!(material instanceof Uint8Array) || material.length !== PQ_SEAL_LENGTHS.seed) {
        throw new PqSealError('bad_key', 'a key seed is 32 bytes');
    }
    const { publicKey, secretKey } = KEM.keygen(material);
    return { kid: kidOf(publicKey), publicKey, secretKey };
}

/** @param {string} routeId @param {string} kid */
function checkNames(routeId, kid) {
    if (typeof routeId !== 'string' || routeId.length > 64 || !ROUTE_ID_SHAPE.test(routeId)) {
        throw new PqSealError('bad_route', 'not a transport seal route id');
    }
    if (!isKid(kid)) throw new PqSealError('bad_format', 'not a transport seal key id');
}

/**
 * The two keys of one exchange.
 * @param {Uint8Array} sharedSecret
 * @param {Uint8Array} kemCiphertext
 * @param {string} routeId
 * @returns {{ reqKey: Uint8Array, resKey: Uint8Array }}
 */
function deriveKeys(sharedSecret, kemCiphertext, routeId) {
    const salt = sha384(kemCiphertext);
    return {
        reqKey: hkdf(sha384, sharedSecret, salt, utf8(`${LABEL}|req|${routeId}`), PQ_SEAL_LENGTHS.aesKey),
        resKey: hkdf(sha384, sharedSecret, salt, utf8(`${LABEL}|res|${routeId}`), PQ_SEAL_LENGTHS.aesKey),
    };
}

/** @param {string} routeId @param {string} kid */
const requestAad = (routeId, kid) => utf8(`${LABEL}|${routeId}|${kid}`);
/** @param {string} routeId @param {string} kid */
const responseAad = (routeId, kid) => utf8(`${LABEL}|res|${routeId}|${kid}`);

/**
 * @param {Uint8Array} aesKey @param {Uint8Array} iv @param {Uint8Array} aad @param {Uint8Array} sealed
 * @returns {unknown} the JSON value inside
 */
function openJson(aesKey, iv, aad, sealed) {
    let plain;
    try {
        plain = gcm(aesKey, iv, aad).decrypt(sealed);
    } catch {
        throw new PqSealError('auth_failed', 'the seal does not open');
    }
    try {
        return JSON.parse(fromUtf8(plain));
    } catch {
        throw new PqSealError('bad_format', 'the sealed content is not JSON');
    }
}

/**
 * @param {unknown} text @param {number | null} length exact length, or null for "at least a tag"
 * @returns {Uint8Array}
 */
function field(text, length) {
    const bytes = b64uDecode(text);
    if (bytes === null || (length === null ? bytes.length < PQ_SEAL_LENGTHS.tag : bytes.length !== length)) {
        throw new PqSealError('bad_format', 'a field of the seal has the wrong form');
    }
    return bytes;
}

/**
 * Seal a request body to the server's public key.
 *
 * `resKey` opens the answer to exactly this request; keep it until the answer is in.
 * @param {{ routeId: string, kid: string, publicKey: Uint8Array, body: unknown, now?: number, randomBytes?: RandomBytes }} input
 * @returns {{ wire: SealedRequest, resKey: Uint8Array }}
 */
export function sealRequest({ routeId, kid, publicKey, body, now = Date.now(), randomBytes = platformRandomBytes }) {
    checkNames(routeId, kid);
    checkedPublicKey(publicKey);
    let encapsulated;
    try {
        encapsulated = KEM.encapsulate(publicKey, randomBytes(PQ_SEAL_LENGTHS.kemRandom));
    } catch {
        throw new PqSealError('bad_key', 'the public key was refused');
    }
    const { cipherText, sharedSecret } = encapsulated;
    const { reqKey, resKey } = deriveKeys(sharedSecret, cipherText, routeId);
    const iv = randomBytes(PQ_SEAL_LENGTHS.iv);
    const ct = gcm(reqKey, iv, requestAad(routeId, kid)).encrypt(utf8(JSON.stringify({ ts: now, body })));
    sharedSecret.fill(0);
    reqKey.fill(0);
    return {
        wire: { pq: PQ_SEAL_VERSION, kid, enc: b64uEncode(cipherText), iv: b64uEncode(iv), ct: b64uEncode(ct) },
        resKey,
    };
}

/**
 * Open a sealed request with the secret key its `kid` names.
 *
 * `ts` is the sender's clock (milliseconds) at sealing; the caller decides how old is too old.
 * @param {{ routeId: string, secretKey: Uint8Array, wire: unknown }} input
 * @returns {{ kid: string, ts: number, body: unknown, resKey: Uint8Array }}
 */
export function openRequest({ routeId, secretKey, wire }) {
    if (!isSealedRequest(wire)) throw new PqSealError('bad_format', 'not a sealed request');
    checkNames(routeId, wire.kid);
    const enc = field(wire.enc, PQ_SEAL_LENGTHS.kemCiphertext);
    const iv = field(wire.iv, PQ_SEAL_LENGTHS.iv);
    const ct = field(wire.ct, null);
    let sharedSecret;
    try {
        sharedSecret = KEM.decapsulate(enc, secretKey);
    } catch {
        throw new PqSealError('auth_failed', 'the seal does not open');
    }
    const { reqKey, resKey } = deriveKeys(sharedSecret, enc, routeId);
    sharedSecret.fill(0);
    let inner;
    try {
        inner = openJson(reqKey, iv, requestAad(routeId, wire.kid), ct);
    } finally {
        reqKey.fill(0);
    }
    if (!isRecord(inner) || typeof inner.ts !== 'number' || !Number.isFinite(inner.ts)) {
        throw new PqSealError('bad_format', 'the sealed request carries no time');
    }
    return { kid: wire.kid, ts: inner.ts, body: inner.body, resKey };
}

/**
 * Seal the answer to a sealed request. `status` is the HTTP status the answer goes out with:
 * inside the seal, so the receiver reads the status the server chose.
 * @param {{ routeId: string, kid: string, resKey: Uint8Array, status: number, body: unknown, randomBytes?: RandomBytes }} input
 * @returns {SealedResponse}
 */
export function sealResponse({ routeId, kid, resKey, status, body, randomBytes = platformRandomBytes }) {
    checkNames(routeId, kid);
    const iv = randomBytes(PQ_SEAL_LENGTHS.iv);
    const ct = gcm(resKey, iv, responseAad(routeId, kid)).encrypt(utf8(JSON.stringify({ status, body })));
    return { pq: PQ_SEAL_VERSION, iv: b64uEncode(iv), ct: b64uEncode(ct) };
}

/**
 * Open the answer to a request sealed with sealRequest().
 * @param {{ routeId: string, kid: string, resKey: Uint8Array, wire: unknown }} input
 * @returns {{ status: number, body: unknown }}
 */
export function openResponse({ routeId, kid, resKey, wire }) {
    if (!isSealedResponse(wire)) throw new PqSealError('bad_format', 'not a sealed response');
    checkNames(routeId, kid);
    const inner = openJson(resKey, field(wire.iv, PQ_SEAL_LENGTHS.iv), responseAad(routeId, kid), field(wire.ct, null));
    if (!isRecord(inner) || typeof inner.status !== 'number' || !Number.isInteger(inner.status)) {
        throw new PqSealError('bad_format', 'the sealed response carries no status');
    }
    return { status: inner.status, body: inner.body };
}
