// @typecheck
// Per-user rate limiter for LLM-backed and studio-app endpoints.
//
// Two backends behind one middleware:
//   • REDIS (when REDIS_URL is configured and the client is ready): a fixed
//     60-second-style window via INCR + PEXPIRE on `rl:{name}:{key}:{window}`.
//     Counts are shared across ALL server replicas, so a documented limit is
//     the real ceiling — with the old in-memory buckets the true limit was
//     N-replicas × max ("adequate as an abuse brake, not an exact quota").
//   • IN-MEMORY sliding window (the original implementation) everywhere else:
//     self-host without Redis keeps working unchanged, and any Redis error
//     FAILS OPEN to this path — a rate limiter must never become an outage.
//
// Usage:
//   const limiter = perUserRateLimit({ windowMs: 60_000, max: 30, name: 'ai-chat' });
//   router.post('/path', limiter, handler);
//
// A route whose requests are not all the same size passes `costFn` and is
// charged per unit of work instead of per request — see below. Such a limiter
// must be mounted AFTER the body parser, since that is where the cost is
// readable.
//
// `name` namespaces the Redis keys AND opts the limiter into the Redis
// backend: an UNNAMED limiter always uses the in-memory path. Deliberate —
// dozens of existing call sites share window/max shapes and would collide in
// one Redis namespace; naming is the explicit, reviewable act of making a
// limit fleet-wide. Name the limiters where the ceiling must be exact across
// replicas (the studio-app set, the routes that spend a model call), leave the
// rest per-replica until named. The unnamed call sites are counted and may only
// go down (`npm run lint:unnamed-rate-limit-ratchet`): a new limiter gets a name.

const { settingValue } = require('../config/serverSettings/current.mts');
const { recordAuthEvent } = require('../telemetry/metrics');
const log = require('../telemetry/log');

let warnedRedisFallback = false;

// A name is a Redis namespace, so two limiters with one name share their
// counters: a user's budget on one route is then spent by the other. The same
// call site building its limiter again is the same limiter (a route factory
// called twice, a limiter rebuilt when its size changes); a second call site
// with the name is reported, once per name.
/** @type {Map<string, string>} name → the call site that used it first */
const nameSites = new Map();
/** @type {Set<string>} */
const warnedNames = new Set();

/** The first stack frame outside this file: who is building the limiter. */
function callSite() {
    const frames = (new Error().stack || '').split('\n').slice(1);
    const frame = frames.find((line) => !line.includes(__filename));
    return frame ? frame.trim() : 'an unknown call site';
}

/** @param {string} name */
function noteLimiterName(name) {
    const site = callSite();
    const first = nameSites.get(name);
    if (first === undefined) { nameSites.set(name, site); return; }
    if (first === site || warnedNames.has(name)) return;
    warnedNames.add(name);
    log.warn(`[RateLimit] The limiter name "${name}" is used twice (${first}; ${site}). With Redis the two share one counter: give each limiter its own name.`);
}

// `costFn` — how much of the budget THIS request spends. Default 1, i.e. the
// window counts requests, which is what every existing call site means. A
// batching endpoint is the case that breaks that assumption: one request may
// carry twenty-five reads, so a request-counting limiter silently stops
// limiting the work. Such a route passes a costFn and is charged for what it
// actually asks for. A cost must be a positive integer; anything else counts
// as 1 rather than as free, because a limiter that can be zeroed by a
// malformed body is not a limiter.
function normalizeCost(value) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? n : 1;
}

/**
 * @param {{
 *   windowMs?: number, max?: number, keyFn?: (req: any) => string, name?: string,
 *   costFn?: (req: any) => number, _redis?: any,
 * }} [options]
 */
function perUserRateLimit({ windowMs, max, keyFn, name, costFn, _redis } = {}) {
    const buckets = new Map(); // key → array of { t: timestamp ms, cost }
    const ns = name || null;
    if (ns) noteLimiterName(ns);

    // Injected in tests; resolved lazily in prod so the require doesn't drag
    // the pg pool into DB-free suites that stub '../db'.
    function currentRedis() {
        if (_redis !== undefined) return _redis; // test hook (may be null)
        try {
            const { getRedis, redisHealthy } = require('../db');
            return redisHealthy() ? getRedis() : null;
        } catch (_) {
            return null;
        }
    }

    // Periodic cleanup so a quiet user's bucket doesn't sit forever.
    const sweep = setInterval(() => {
        const cutoff = Date.now() - windowMs;
        for (const [k, arr] of buckets) {
            const filtered = arr.filter(e => e.t > cutoff);
            if (filtered.length === 0) buckets.delete(k);
            else if (filtered.length !== arr.length) buckets.set(k, filtered);
        }
    }, Math.max(60_000, windowMs));
    if (sweep.unref) sweep.unref();

    function deny(res, retryAfterSecs) {
        recordAuthEvent({ kind: 'rate_limit', status: 'blocked' });
        const retryAfter = Math.max(1, retryAfterSecs);
        res.set('Retry-After', String(retryAfter));
        return res.status(429).json({
            error: `Too many requests — limit is ${max} per ${Math.round(windowMs / 1000)}s. Retry in ~${retryAfter}s.`,
        });
    }

    function checkMemory(key, cost, res, next, onDeny) {
        const now = Date.now();
        const cutoff = now - windowMs;
        const arr = (buckets.get(key) || []).filter(e => e.t > cutoff);
        const spent = arr.reduce((sum, e) => sum + e.cost, 0);
        // `>` not `>=`: a request costing more than the whole budget would
        // otherwise be refused forever rather than merely once per window. The
        // route's own per-batch cap is what keeps a single cost sane.
        if (spent + cost > max) {
            // arr is empty when a single request costs more than the whole
            // budget (nothing spent yet): there is no oldest entry to wait on,
            // so advise a full window (BFSF-454).
            const resetAt = arr.length ? arr[0].t + windowMs : now + windowMs;
            deny(res, Math.ceil((resetAt - now) / 1000));
            if (onDeny) onDeny();
            return;
        }
        arr.push({ t: now, cost });
        buckets.set(key, arr);
        next();
    }

    function run(req, res, next, onDeny) {
        const key = (typeof keyFn === 'function' ? keyFn(req) : null)
            || req.session?.user?.id
            || req.ip
            || 'anon';
        const cost = typeof costFn === 'function' ? normalizeCost(costFn(req)) : 1;
        return spend(key, cost, res, next, onDeny);
    }

    function spend(key, cost, res, next, onDeny) {
        const redis = ns ? currentRedis() : null;
        if (!redis) return checkMemory(key, cost, res, next, onDeny);

        const now = Date.now();
        const windowStart = Math.floor(now / windowMs);
        const redisKey = `rl:${ns}:${key}:${windowStart}`;
        // INCR (or INCRBY when this request costs more than one) + first-hit
        // PEXPIRE. The extra second of expiry absorbs clock skew between
        // replicas; the key dies on its own either way. A cost of 1 stays on
        // plain INCR so the dozens of existing call sites issue byte-identical
        // commands to the ones they always have.
        (cost === 1 ? redis.incr(redisKey) : redis.incrby(redisKey, cost))
            .then(async (count) => {
                if (count === cost) {
                    try { await redis.pexpire(redisKey, windowMs + 1000); } catch (_) { log.warn('could not set the rate-limit window expiry', _); }
                }
                if (count > max) {
                    const windowEnd = (windowStart + 1) * windowMs;
                    deny(res, Math.ceil((windowEnd - now) / 1000));
                    if (onDeny) onDeny();
                    return;
                }
                next();
            })
            .catch((err) => {
                if (!warnedRedisFallback) {
                    warnedRedisFallback = true;
                    log.warn(`[RateLimit] Redis error (${err.message}) — falling back to in-memory limits (per replica). This warning logs once.`);
                }
                checkMemory(key, cost, res, next, onDeny);
            });
    }

    function rateLimitMiddleware(req, res, next) { return run(req, res, next); }
    // The name a route test can read off the chain (testUtils/routeHarness limitersOn).
    rateLimitMiddleware.limiterName = ns;

    // Awaitable form for call sites that cannot be mounted as middleware: the
    // Redis path answers asynchronously, so reading a flag set by `next`
    // right after the call sees "denied" for every request (BFSF-459).
    // Resolves true when the request may proceed; false when a 429 was sent.
    rateLimitMiddleware.check = (req, res) => new Promise((resolve) => {
        run(req, res, () => resolve(true), () => resolve(false));
    });

    // Request-free form for work that runs after the request has gone (a background job
    // spending the same per-(viewer, app) bucket a click spends): `key` is what keyFn would
    // return. Resolves { ok: true } when charged, else { ok: false, retryAfterSecs }.
    /**
     * @param {string} key
     * @param {number} [cost]
     * @returns {Promise<{ ok: true } | { ok: false, retryAfterSecs: number }>}
     */
    rateLimitMiddleware.take = (key, cost = 1) => new Promise((resolve) => {
        let retryAfterSecs = 1;
        const res = {
            set(/** @type {string} */ name, /** @type {string} */ value) { if (name === 'Retry-After') retryAfterSecs = Math.max(1, Number(value) || 1); return res; },
            status() { return { json() { return undefined; } }; },
        };
        spend(String(key), normalizeCost(cost), res, () => resolve({ ok: true }), () => resolve({ ok: false, retryAfterSecs }));
    });

    return rateLimitMiddleware;
}

/**
 * A per-user budget on a route that spends money or minutes (a model call, a
 * transcription, an image), sized by the operator: `env` names the variable
 * that holds the requests per window, `fallback` is the generous default when
 * it is unset, and 0 switches the limit off. Always named, so the count is
 * fleet-wide once Redis is there (`name` above).
 *
 *   const chatLimiter = spendLimiter({ env: 'DIRECT_CHAT_RPM', fallback: 60, name: 'direct-chat' });
 *
 * @param {{ env: string, fallback: number, name: string, windowMs?: number,
 *   keyFn?: (req: Req) => string, costFn?: (req: Req) => number, _env?: Record<string, string | undefined> }} opts
 * @returns {((req: Req, res: Res, next: Next) => unknown) & { limiterName: string, max: number }}
 */
function spendLimiter({ env, fallback, name, windowMs = 60_000, keyFn, costFn, _env = process.env }) {
    const raw = settingValue(env, _env);
    const parsed = raw === undefined || raw === '' ? NaN : parseInt(raw, 10);
    const max = Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
    if (max === 0) {
        const open = (/** @type {Req} */ _req, /** @type {Res} */ _res, /** @type {Next} */ next) => next();
        return Object.assign(open, { limiterName: name, max: 0 });
    }
    return Object.assign(perUserRateLimit({ windowMs, max, name, keyFn, costFn }), { max });
}

/**
 * A limiter whose size the operator sets, counted per process like every
 * unnamed limiter: `max` 0 switches it off, anything else is the requests per
 * window. The caller reads `max` from its own policy (unset or not a number:
 * the default; 0: unlimited).
 *
 * @param {{ max: number, windowMs?: number, keyFn?: (req: any) => string }} opts
 * @returns {(req: any, res: any, next: Next) => unknown}
 */
function limiterUnlessZero({ max, windowMs = 60_000, keyFn }) {
    if (max === 0) return function rateLimitOff(_req, _res, next) { return next(); };
    return perUserRateLimit({ windowMs, max, keyFn });
}

module.exports = { perUserRateLimit, spendLimiter, limiterUnlessZero };

/** @typedef {{ session?: Partial<import('express').Request['session']>, ip?: string }} Req  the fields the limiter reads (also called outside Express with a bare carrier) */

/** @typedef {{ set(name: string, value: string): unknown, status(code: number): { json(body: unknown): unknown } }} Res */

/** @typedef {import('express').NextFunction} Next */
