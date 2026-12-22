// @typecheck strict
// Counts depend on the caller's effective framework permissions. Keep a
// bounded set of views per organisation so a single invalidation drops all
// views, including any reads which were already running at the time.
const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 5000;
const MAX_VIEWS = 24;
const _cache = new Map();

/** @param {string | number | null} [orgId] */
function invalidate(orgId) {
    if (orgId == null) _cache.clear();
    else _cache.delete(String(orgId));
}

/** @param {string | number} orgId */
function views(orgId) {
    const id = String(orgId);
    let entries = _cache.get(id);
    if (!entries) {
        if (_cache.size >= CACHE_MAX_ENTRIES) _cache.delete(_cache.keys().next().value);
        entries = new Map();
        _cache.set(id, entries);
    }
    return entries;
}

/** @param {string | number} orgId @param {number} [now] */
function get(orgId, now = Date.now(), key = '') {
    const entries = _cache.get(String(orgId));
    const hit = entries?.get(key);
    if (!hit) return null;
    if (now - hit.at <= CACHE_TTL_MS) return hit.body;
    entries.delete(key);
    if (!entries.size) invalidate(orgId);
    return null;
}

/** @param {string | number} orgId @param {Record<string, any>} body @param {number} [now] */
function set(orgId, body, now = Date.now(), key = '') {
    const entries = views(orgId);
    if (!entries.has(key) && entries.size >= MAX_VIEWS) entries.delete(entries.keys().next().value);
    entries.set(key, { at: now, body });
}

/**
 * A complete dashboard also answers the badge. The reverse is never true.
 * Simultaneous reads join a pending result. Partial or failed reads are
 * retried, and a late completion cannot resurrect a stale entry.
 * @param {string} orgId
 * @param {string} viewer
 * @param {boolean} badge
 * @param {() => Promise<{body: Record<string, unknown>, partial: boolean}>} compute
 * @param {() => number} [now]
 */
async function load(orgId, viewer, badge, compute, now = Date.now) {
    const fullKey = JSON.stringify([viewer, false]);
    const key = badge ? JSON.stringify([viewer, true]) : fullKey;
    const cached = get(orgId, now(), fullKey) || (badge && get(orgId, now(), key));
    if (cached) return cached;
    const pending = Promise.resolve().then(compute).then(({ body, partial }) => {
        if (get(orgId, now(), key) === pending) {
            if (partial) _cache.get(String(orgId)).delete(key);
            else set(orgId, body, now(), key);
        }
        return body;
    }).catch(err => {
        if (get(orgId, now(), key) === pending) _cache.get(String(orgId)).delete(key);
        throw err;
    });
    set(orgId, pending, now(), key);
    return pending;
}

/** Tests only. */
function clear() { _cache.clear(); }
function size() { return _cache.size; }

module.exports = { invalidate, get, set, load, clear, size, CACHE_TTL_MS, CACHE_MAX_ENTRIES };
