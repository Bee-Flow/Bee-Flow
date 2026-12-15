// @typecheck strict
'use strict';
/**
 * A Nextcloud login can be an email address or LDAP login rather than
 * the uid used in DAV paths. Resolve it once per connection, including
 * when several cold automation workers on this process ask together.
 */
const { createHmac, randomBytes } = require('node:crypto');
const { nextcloudFetch } = require('./nextcloudTarget');
const { fallback } = require('../utils/bestEffort');

const CACHE_TTL_MS = 60 * 60_000;
const RETRY_MS = 15_000;
const MAX_KEYS = 5000;
const salt = randomBytes(32);
/** @type {Map<string, { uid: string, expiresAt: number }>} */
const cache = new Map();
/** @type {Map<string, Promise<string>>} */
const requests = new Map();

/** @param {string} baseUrl @param {string} authorization @param {number} timeout */
async function readUid(baseUrl, authorization, timeout) {
    const res = await nextcloudFetch(`${baseUrl}/ocs/v2.php/cloud/user?format=json`, {
        method: 'GET',
        headers: { Authorization: authorization, 'OCS-APIRequest': 'true', Accept: 'application/json' },
        signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`Failed to resolve Nextcloud uid (${res.status})`);
    }
    const body = /** @type {{ ocs?: { data?: { id?: unknown } } }} */ (await res.json());
    const uid = body?.ocs?.data?.id;
    if (typeof uid !== 'string' || !uid) throw new Error('Nextcloud uid not present in OCS response');
    return uid;
}

/** @param {string} key @param {string} uid @param {number} ttl */
function remember(key, uid, ttl) {
    if (cache.size >= MAX_KEYS) {
        const oldest = cache.keys().next();
        if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(key, { uid, expiresAt: Date.now() + ttl });
    return uid;
}

/**
 * Use a per-process fingerprint. No raw credential is a cache key and
 * replacing a connection never waits for or reuses the old identity.
 * @param {string | undefined} userId
 * @param {string} baseUrl
 * @param {string} authorization
 * @param {number} timeout
 * @param {string} [login] Only app passwords support a login-name fallback.
 */
async function resolve(userId, baseUrl, authorization, timeout, login) {
    const key = createHmac('sha256', salt).update(JSON.stringify([userId, baseUrl, authorization])).digest('hex');
    const hit = cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.uid;
    cache.delete(key);
    const pending = requests.get(key);
    if (pending) return pending;
    const request = readUid(baseUrl, authorization, timeout).then(
        uid => remember(key, uid, CACHE_TTL_MS),
        err => {
            if (!login) throw err;
            fallback('integrations/nextcloudUid:resolveBasicUid', err);
            return remember(key, login, RETRY_MS);
        },
    );
    requests.set(key, request);
    try { return await request; } finally { requests.delete(key); }
}

/** @param {string} userId @param {{ username: string }} creds @param {string} baseUrl @param {string} authorization */
function resolveBasicUid(userId, creds, baseUrl, authorization) {
    return resolve(userId, baseUrl, authorization, 5000, creds.username);
}

/** @param {string | undefined} userId @param {string} baseUrl @param {string} token @param {number} timeout */
function resolveBearerUid(userId, baseUrl, token, timeout) {
    return resolve(userId, baseUrl, `Bearer ${token}`, timeout);
}

module.exports = { resolveBasicUid, resolveBearerUid };
