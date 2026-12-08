// @typecheck strict
/**
 * Transport seal: bytes to text and back. base64url without padding, written out here so the
 * server, the browser and the phone encode and refuse exactly the same texts (no Buffer, no
 * atob); UTF-8 through TextEncoder/TextDecoder, which all three have.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** @type {Int8Array} */
const VALUE_OF = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) VALUE_OF[ALPHABET.charCodeAt(i)] = i;

/**
 * Bytes as base64url, no padding.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function b64uEncode(bytes) {
    let out = '';
    let i = 0;
    for (; i + 2 < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63] + ALPHABET[n & 63];
    }
    if (i + 1 === bytes.length) {
        const n = bytes[i] << 16;
        out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63];
    } else if (i + 2 === bytes.length) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
        out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63];
    }
    return out;
}

/**
 * base64url (no padding) as bytes, or null for anything else: another character, padding, a
 * length no encoder writes, or loose bits in the last character. One text per byte string.
 * @param {unknown} text
 * @returns {Uint8Array | null}
 */
export function b64uDecode(text) {
    if (typeof text !== 'string') return null;
    const rest = text.length % 4;
    if (rest === 1) return null;
    const out = new Uint8Array(Math.floor((text.length * 3) / 4));
    let acc = 0;
    let bits = 0;
    let o = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        const v = code < 128 ? VALUE_OF[code] : -1;
        if (v < 0) return null;
        acc = ((acc << 6) | v) & 0xffffff;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[o++] = (acc >> bits) & 0xff;
        }
    }
    // What is left of the last character must be zero bits.
    if (bits > 0 && (acc & ((1 << bits) - 1)) !== 0) return null;
    return out;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** @param {string} text @returns {Uint8Array} */
export function utf8(text) {
    return encoder.encode(text);
}

/** @param {Uint8Array} bytes @returns {string} */
export function fromUtf8(bytes) {
    return decoder.decode(bytes);
}

/** @param {Uint8Array} bytes @returns {string} lower-case hex */
export function hex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return out;
}
