// @typecheck strict
/**
 * OPAQUE v2: the key wrapping around the OPAQUE protocol, one format for the server, the browser
 * and the phone.
 *
 * OPAQUE itself (the password-authenticated key exchange) is @serenity-kit/opaque on the server and
 * in the browser, and its pure-TypeScript port on the phone (mobile/src/core/crypto/opaque). It
 * gives the client two keys: the export key (stable per password, never seen by the server) and
 * the session key (fresh per sign-in, also derived by the server). This module is what is done
 * with them, and it is the only definition of it:
 *
 *   - wrap the data encryption key (DEK) under the export key (`wrapKeyFromExport`, `wrapDek`);
 *   - wrap the DEK under the recovery key, with a stored random salt (`recoveryWrapKey`);
 *   - hand the DEK to the server's session inside the sealed finish request, under one more
 *     AES layer keyed by the session key and bound to the sign-in (`sealDekForSession`).
 *
 * Every wrap is AES-256-GCM with a 12-byte IV and a 16-byte tag, keyed by HKDF-SHA384, with the
 * purpose in the authenticated data. An envelope is `{ v: 2, iv, authTag, data }` in lower-case
 * hex: the same three fields the older envelopes had, plus the version that tells a reader which
 * derivation opens it.
 *
 * Pure: no store, no network, no platform crypto. The randomness is the caller's to pass in
 * (`random`), so the recorded vectors replay byte for byte everywhere.
 */

import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha384 } from '@noble/hashes/sha2.js';

/** The OPAQUE suite every client and the server run: ristretto255, SHA-512, Argon2id 64 MiB × 3 × 4. */
export const OPAQUE_SUITE = 'ristretto255-sha512-argon2id-m65536-t3-p4';

/** The version written into every envelope of this module. */
export const ENVELOPE_VERSION = 2;

/** What a wrap is for; part of the key derivation and of the authenticated data. */
export const PURPOSES = Object.freeze({
    password: 'password-dek',
    pin: 'pin-dek',
    recovery: 'recovery-dek',
});

/** @typedef {'password-dek' | 'pin-dek' | 'recovery-dek'} WrapPurpose */
/** @typedef {{ v: 2, iv: string, authTag: string, data: string }} KeyEnvelope */
/** @typedef {(length: number) => Uint8Array} RandomBytes */

const LABEL = 'bf-opaque-v2';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
export const DEK_BYTES = 32;
export const RECOVERY_KEY_BYTES = 32;
export const RECOVERY_SALT_BYTES = 32;

const encoder = new TextEncoder();
/** @param {string} text */
const utf8 = (text) => encoder.encode(text);

/** @param {Uint8Array} bytes @returns {string} */
export function toHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return out;
}

const HEX = '0123456789abcdef';

/** @param {unknown} text @returns {Uint8Array | null} lower- or upper-case hex, else null */
export function fromHex(text) {
    if (typeof text !== 'string' || text.length % 2 !== 0) return null;
    const out = new Uint8Array(text.length / 2);
    for (let i = 0; i < out.length; i++) {
        const hi = HEX.indexOf(text[i * 2].toLowerCase());
        const lo = HEX.indexOf(text[i * 2 + 1].toLowerCase());
        if (hi < 0 || lo < 0) return null;
        out[i] = (hi << 4) | lo;
    }
    return out;
}

const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * A key the OPAQUE library hands out, as bytes. @serenity-kit/opaque writes base64url without
 * padding; older callers held standard base64. Both read; anything else is null.
 * @param {unknown} text
 * @returns {Uint8Array | null}
 */
export function keyBytes(text) {
    if (typeof text !== 'string' || text.length === 0) return null;
    let end = text.length;
    while (end > 0 && text[end - 1] === '=') end--;
    const clean = text.slice(0, end);
    const out = [];
    let acc = 0;
    let bits = 0;
    for (const ch of clean) {
        let v = B64U.indexOf(ch);
        if (v < 0) v = B64.indexOf(ch);
        if (v < 0) return null;
        acc = ((acc << 6) | v) & 0xffffff;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push((acc >> bits) & 0xff);
        }
    }
    return Uint8Array.from(out);
}

/**
 * @param {Uint8Array} ikm @param {string} salt @param {string} info
 * @returns {Uint8Array}
 */
const derive = (ikm, salt, info) => hkdf(sha384, ikm, utf8(salt), utf8(info), KEY_BYTES);

/**
 * The wrapping key for the DEK under a password or PIN: HKDF-SHA384 over the OPAQUE export key.
 * @param {string} exportKey the export key as @serenity-kit/opaque (or the phone's port) returns it
 * @param {WrapPurpose} purpose PURPOSES.password or PURPOSES.pin
 * @returns {Uint8Array}
 */
export function wrapKeyFromExport(exportKey, purpose) {
    const ikm = keyBytes(exportKey);
    if (!ikm || ikm.length < 32) throw new Error('The OPAQUE export key is malformed.');
    return derive(ikm, `${LABEL}|kek`, `${LABEL}|${purpose}`);
}

/**
 * The wrapping key under the recovery key. The recovery key is 32 random bytes, so HKDF with the
 * stored salt is enough; no password stretching.
 * @param {Uint8Array} recoveryKey the raw 32 bytes (parseRecoveryKey)
 * @param {Uint8Array} salt the account's stored recovery salt
 * @returns {Uint8Array}
 */
export function recoveryWrapKey(recoveryKey, salt) {
    if (recoveryKey.length !== RECOVERY_KEY_BYTES) throw new Error('A recovery key is 32 bytes.');
    if (salt.length !== RECOVERY_SALT_BYTES) throw new Error('A recovery salt is 32 bytes.');
    return hkdf(sha384, recoveryKey, salt, utf8(`${LABEL}|${PURPOSES.recovery}`), KEY_BYTES);
}

/**
 * @param {Uint8Array} plaintext @param {Uint8Array} key @param {string} aad @param {RandomBytes} random
 * @returns {KeyEnvelope}
 */
function seal(plaintext, key, aad, random) {
    const iv = random(IV_BYTES);
    const sealed = gcm(key, iv, utf8(aad)).encrypt(plaintext);
    return {
        v: ENVELOPE_VERSION,
        iv: toHex(iv),
        authTag: toHex(sealed.subarray(sealed.length - TAG_BYTES)),
        data: toHex(sealed.subarray(0, sealed.length - TAG_BYTES)),
    };
}

/**
 * @param {unknown} envelope @param {Uint8Array} key @param {string} aad
 * @returns {Uint8Array | null} the plaintext, or null when the envelope is not one of ours or does not open
 */
function open(envelope, key, aad) {
    if (!isV2Envelope(envelope)) return null;
    const iv = fromHex(envelope.iv);
    const tag = fromHex(envelope.authTag);
    const data = fromHex(envelope.data);
    // The tag is 16 bytes, always: a shorter one is refused, never checked.
    if (!iv || iv.length !== IV_BYTES || !tag || tag.length !== TAG_BYTES || !data) return null;
    const joined = new Uint8Array(data.length + TAG_BYTES);
    joined.set(data);
    joined.set(tag, data.length);
    try {
        return gcm(key, iv, utf8(aad)).decrypt(joined);
    } catch {
        return null;
    }
}

/**
 * Is this an envelope of this module (and not an older one)?
 * @param {unknown} value
 * @returns {value is KeyEnvelope}
 */
export function isV2Envelope(value) {
    if (!value || typeof value !== 'object') return false;
    const e = /** @type {Record<string, unknown>} */ (value);
    return e.v === ENVELOPE_VERSION && typeof e.iv === 'string' && typeof e.authTag === 'string' && typeof e.data === 'string';
}

/**
 * Wrap the DEK.
 * @param {Uint8Array} dek 32 bytes
 * @param {Uint8Array} key from wrapKeyFromExport or recoveryWrapKey
 * @param {WrapPurpose} purpose
 * @param {RandomBytes} random
 * @returns {KeyEnvelope}
 */
export function wrapDek(dek, key, purpose, random) {
    if (dek.length !== DEK_BYTES) throw new Error('A DEK is 32 bytes.');
    return seal(dek, key, `${LABEL}|${purpose}`, random);
}

/**
 * Open a wrapped DEK, or null.
 * @param {unknown} envelope
 * @param {Uint8Array} key
 * @param {WrapPurpose} purpose
 * @returns {Uint8Array | null}
 */
export function unwrapDek(envelope, key, purpose) {
    const dek = open(envelope, key, `${LABEL}|${purpose}`);
    return dek && dek.length === DEK_BYTES ? dek : null;
}

/**
 * The inner layer of the DEK in a sealed finish request: AES-256-GCM under a key derived from the
 * OPAQUE session key, bound to this one sign-in (`loginId`) in the key and the authenticated data.
 * The transport seal around the request is the outer layer.
 * @param {Uint8Array} dek
 * @param {string} sessionKey the OPAQUE session key as the library returns it
 * @param {string} loginId the sign-in the server named at the start step
 * @param {RandomBytes} random
 * @returns {KeyEnvelope}
 */
export function sealDekForSession(dek, sessionKey, loginId, random) {
    if (dek.length !== DEK_BYTES) throw new Error('A DEK is 32 bytes.');
    return seal(dek, sessionLayerKey(sessionKey, loginId), `${LABEL}|dek-transfer|${loginId}`, random);
}

/**
 * The server's side of sealDekForSession: the DEK, or null.
 * @param {unknown} envelope
 * @param {string} sessionKey
 * @param {string} loginId
 * @returns {Uint8Array | null}
 */
export function openDekForSession(envelope, sessionKey, loginId) {
    const dek = open(envelope, sessionLayerKey(sessionKey, loginId), `${LABEL}|dek-transfer|${loginId}`);
    return dek && dek.length === DEK_BYTES ? dek : null;
}

/** @param {string} sessionKey @param {string} loginId */
function sessionLayerKey(sessionKey, loginId) {
    const ikm = keyBytes(sessionKey);
    if (!ikm || ikm.length < 32) throw new Error('The OPAQUE session key is malformed.');
    return derive(ikm, `${LABEL}|session`, `${LABEL}|dek-transfer|${loginId}`);
}

/**
 * A new recovery key: 32 random bytes, shown as 8 groups of 8 upper-case hex digits.
 * @param {RandomBytes} random
 * @returns {{ raw: Uint8Array, formatted: string }}
 */
export function generateRecoveryKey(random) {
    const raw = random(RECOVERY_KEY_BYTES);
    return { raw, formatted: formatRecoveryKey(raw) };
}

/** @param {Uint8Array} raw @returns {string} */
export function formatRecoveryKey(raw) {
    const hex = toHex(raw).toUpperCase();
    const groups = [];
    for (let i = 0; i < hex.length; i += 8) groups.push(hex.slice(i, i + 8));
    return groups.join('-');
}

/**
 * A recovery key as typed (dashes and spaces ignored, any case) as its 32 bytes, or null.
 * @param {unknown} text
 * @returns {Uint8Array | null}
 */
export function parseRecoveryKey(text) {
    if (typeof text !== 'string') return null;
    let hex = '';
    for (const ch of text) if (ch !== '-' && ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') hex += ch;
    if (hex.length !== RECOVERY_KEY_BYTES * 2) return null;
    return fromHex(hex);
}

/**
 * Overwrite key bytes the caller holds.
 * @param {...(Uint8Array | null | undefined)} buffers
 */
export function wipe(...buffers) {
    for (const b of buffers) if (b) b.fill(0);
}
