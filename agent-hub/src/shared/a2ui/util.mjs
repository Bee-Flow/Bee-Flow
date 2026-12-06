// @typecheck strict
/**
 * A2UI: small helpers the other modules share. Plain objects, identifiers, sizes, JSON text and the rule for
 * media URLs.
 */

import { A2UI_LIMITS } from './limits.mjs';

/** UAX #31 identifier: XID_Start or underscore, then XID_Continue (component ids, function and property names). */
const UAX31 = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

/** Surface ids: letters, digits and `_ - . :` (MCP templates use ids such as `recipe-card`). */
const SURFACE_ID = /^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;

/** Names a plain object must never get as an own key through a copy or a lookup. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/**
 * @param {object} obj
 * @param {string} key
 */
export function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * The own value of `key`, never one from the prototype chain.
 * @param {unknown} obj
 * @param {string} key
 * @returns {unknown}
 */
export function own(obj, key) {
    if (obj === null || typeof obj !== 'object') return undefined;
    return hasOwn(obj, key) ? /** @type {Record<string, unknown>} */ (obj)[key] : undefined;
}

/**
 * A copy of `obj` with `key` set, as an own data property (safe for any key, `__proto__` included).
 * @template T
 * @param {Record<string, T>} obj
 * @param {string} key
 * @param {T} value
 * @returns {Record<string, T>}
 */
export function withKey(obj, key, value) {
    const out = { ...obj };
    Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
    return out;
}

/** @param {string} key */
export function isUnsafeKey(key) {
    return UNSAFE_KEYS.has(key);
}

/**
 * A component id (or another catalogue identifier): UAX #31, at most `idLength` characters.
 * @param {unknown} id
 * @returns {id is string}
 */
export function isA2uiIdentifier(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= A2UI_LIMITS.idLength && UAX31.test(id) && id !== '__proto__';
}

/**
 * @param {unknown} id
 * @returns {id is string}
 */
export function isSurfaceId(id) {
    return typeof id === 'string' && id.length <= A2UI_LIMITS.idLength && SURFACE_ID.test(id) && !UNSAFE_KEYS.has(id);
}

/** @param {string} text */
export function codePointLength(text) {
    let n = 0;
    for (let i = 0; i < text.length; i++) {
        const cu = text.charCodeAt(i);
        if (cu >= 0xd800 && cu <= 0xdbff && i + 1 < text.length) {
            const low = text.charCodeAt(i + 1);
            if (low >= 0xdc00 && low <= 0xdfff) i++;
        }
        n++;
    }
    return n;
}

/** @param {string} text */
export function utf8Bytes(text) {
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
        const cu = text.charCodeAt(i);
        if (cu < 0x80) bytes += 1;
        else if (cu < 0x800) bytes += 2;
        else if (cu >= 0xd800 && cu <= 0xdbff && i + 1 < text.length) { bytes += 4; i++; }
        else bytes += 3;
    }
    return bytes;
}

/**
 * UTF-8 bytes of a value as JSON; Infinity when it cannot be written as JSON (a cycle).
 * @param {unknown} value
 */
export function jsonBytes(value) {
    try {
        const text = JSON.stringify(value);
        return text === undefined ? 0 : utf8Bytes(text);
    } catch {
        return Infinity;
    }
}

/**
 * A deep JSON copy, or undefined when the value is not JSON (a cycle, a BigInt).
 * @param {unknown} value
 * @returns {unknown}
 */
export function cloneJson(value) {
    try {
        const text = JSON.stringify(value);
        return text === undefined ? undefined : JSON.parse(text);
    } catch {
        return undefined;
    }
}

/**
 * A2UI messages written as text: a JSON array, one JSON object, or JSONL (one object per line).
 * Null when the text is none of those.
 * @param {string} text
 * @returns {unknown[] | null}
 */
export function parseA2uiText(text) {
    const trimmed = text.trim();
    if (!trimmed) return null;
    try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed;
        if (parsed !== null && typeof parsed === 'object') return [parsed];
        return null;
    } catch {
        // not one JSON value: try JSONL
    }
    /** @type {unknown[]} */
    const out = [];
    for (const line of trimmed.split(/\r?\n/)) {
        const l = line.trim();
        if (!l) continue;
        try {
            const parsed = JSON.parse(l);
            if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
            out.push(parsed);
        } catch {
            return null;
        }
    }
    return out.length ? out : null;
}

/**
 * Whether a media URL (Image.url, Video.url, Video.posterUrl, AudioPlayer.url) may be loaded: an `https://` URL
 * with a host, or a path on Bee Flow's own server under `/api/` (for example `/api/storage/file/...`, the stored copy
 * of an image from a web search). Everything else is refused: `http:`, `data:`, `javascript:`, `blob:`, `//host`,
 * other relative paths, and any URL holding a tab, a line break, a backslash or a `..` segment.
 * @param {unknown} url
 * @returns {boolean}
 */
export function isAllowedA2uiMediaUrl(url) {
    if (typeof url !== 'string') return false;
    const value = url.replace(/^[\s\u0000-\u001f]+|[\s\u0000-\u001f]+$/g, '');
    if (!value || value.length > A2UI_LIMITS.stringLength) return false;
    if (/[\u0000-\u001f\u007f\\\s]/.test(value)) return false;
    if (value.startsWith('/')) {
        if (!value.startsWith('/api/')) return false;
        const path = value.split(/[?#]/, 1)[0];
        return !path.split('/').some((seg) => seg === '..' || seg === '.' || seg.toLowerCase() === '%2e%2e');
    }
    if (!/^https:\/\/[^/?#]/i.test(value)) return false;
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'https:' && parsed.hostname.length > 0 && !parsed.username && !parsed.password;
    } catch {
        return false;
    }
}
