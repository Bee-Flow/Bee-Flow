// @typecheck
'use strict';
/**
 * A real router behind a real express app, for the `*.validation.test.js`
 * files that prove a refused request never reaches the store — without
 * reaching into the module system (`count-ratchet.mjs module-mock`).
 *
 * Test-only code, so it lives in testUtils/, not in core/http/. It serves a
 * router the way index.js does, through core/http/terminalErrorHandler, which
 * is why testUtils/ is test support rather than platform in layering.test.js.
 *
 * Two seams, both on objects the product already shares:
 *
 *   - `db.pool`. Every store query goes through `pool.query` or
 *     `pool.connect`, so recording them is the proof that nothing was read or
 *     written. A query answers no rows unless the test says otherwise.
 *   - the gates exported by `auth/permissions` and re-exported by `auth`.
 *     Routes destructure them when they are required, so `openGates()` has to
 *     run BEFORE the router is required. The replacements check the session
 *     only: without one they still answer 401, so "the session is checked
 *     before the body" stays testable.
 *
 * Usage:
 *   const h = require('../testUtils/routeHarness');
 *   const db = h.recordDb();
 *   h.openGates();
 *   const router = require('./templates');
 *   const api = h.serve('/api/templates', router);
 *   test.after(api.close);
 *   const res = await api.call('POST', '/api/templates', { body: { nme: 'x' } });
 *   assert.strictEqual(res.status, 400);
 *   assert.deepStrictEqual(db.queries, []);
 */

const http = require('node:http');
const express = require('express');
const log = require('../telemetry/log');

const USER = { id: 'u1', organizationId: 'org1', role: 'user', email: 'u1@example.test' };

// Schema bootstrap the stores run on their own, whenever they are first
// loaded or used: DDL, the transaction and lock plumbing around it, and the
// catalogue reads that decide whether a migration is needed, and the schema
// ledger's reads and writes (schema_migrations, stores/lib/ddlLedger.js). None
// of it is a request reaching a store, so `queries` leaves it out.
const BOOTSTRAP = /^\s*(CREATE|ALTER|DROP|COMMENT|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SET|DO\b)|pg_advisory|information_schema|pg_catalog|pg_extension|pg_indexes|to_regclass|\bschema_migrations\b/i;

/**
 * Record every query instead of sending it. `answer(sql, params)` may return a
 * `{ rows }` result for the query; anything else answers no rows. `queries`
 * holds the ones that read or write data, `calls` the same with their params,
 * `all` every statement.
 *
 * With `pg` (a PGlite, e.g. testUtils/pgliteTemplate.js ladderPglite()) every
 * statement is still recorded, and then RUN on that database instead of
 * answered by `answer`: a request that reaches the store reads and writes real
 * rows.
 *
 * @param {(sql: string, params?: any) => any} [answer]
 * @param {{ pg?: import('@electric-sql/pglite').PGlite }} [options]
 */
function recordDb(answer = () => undefined, { pg } = {}) {
    const db = require('../db');
    const queries = [];
    const all = [];
    const calls = [];
    const run = pg ? require('./pglitePool').pgliteQuery(pg) : null;
    let pending = 0;
    const query = async (sql, params) => {
        const text = typeof sql === 'string' ? sql : sql?.text || '';
        all.push(text);
        if (!BOOTSTRAP.test(text)) { queries.push(text); calls.push({ sql: text, params }); }
        if (run) {
            pending++;
            try { return await run(sql, params); } finally { pending--; }
        }
        const out = answer(text, params);
        return out ? { rowCount: (out.rows || []).length, ...out } : { rows: [], rowCount: 0 };
    };
    db.pool.query = query;
    db.pool.connect = /** @type {typeof db.pool.connect} */ (/** @type {unknown} */ (async () => ({ query, release() {} })));
    const reset = () => { queries.length = 0; all.length = 0; calls.length = 0; };
    /**
     * Stores that initialise when they are loaded keep querying for a while
     * after the router is required (schema, backfills). Wait until the
     * database has been quiet for `quietMs` with no statement still running
     * (on a loaded machine a slow statement outlasts any fixed window; the cap
     * only bounds a database that never goes quiet), then
     * forget what was recorded.
     */
    async function settle(quietMs = 150, maxMs = 30_000) {
        const start = Date.now();
        let seen = -1;
        while ((seen !== all.length || pending > 0) && Date.now() - start < maxMs) {
            seen = all.length;
            await new Promise((r) => setTimeout(r, quietMs));
        }
        reset();
    }
    return { queries, calls, all, reset, settle };
}

const needsSession = (req, res, next) => {
    if (!req.session?.isAuthenticated || !req.session.user) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    return next();
};

/**
 * The start of a route test that must swap gates BEFORE it requires its
 * router (routers destructure their gates at load) and cannot use openGates,
 * which requires auth/index and with it every auth router: the recording
 * database (recordDb), a swap set (testUtils/swaps), and the named gates of
 * `auth/permissions` swapped on the module object for the session-only check.
 * `swaps.restore()` puts them back.
 */
function sessionGated(names) {
    const db = recordDb();
    const swaps = require('./swaps').makeSwaps();
    const permissions = require('../auth/permissions');
    for (const name of names) swaps.swap(permissions, name, needsSession);
    return { db, swaps, permissions };
}

/**
 * Replace the session gates with session-only versions. `overrides` replaces
 * any other export of `auth/permissions` (and its `auth` re-export) by name.
 */
function openGates(overrides = {}) {
    const perms = require('../auth/permissions');
    const auth = require('../auth');
    const gates = {
        requireAuth: needsSession,
        requireAdmin: needsSession,
        requireSuperAdmin: needsSession,
        requireOrgAdmin: () => needsSession,
        requirePrimaryOrgAdmin: () => needsSession,
        requirePermission: () => needsSession,
        requirePluginAdmin: needsSession,
        requireActiveOrg: needsSession,
        requireActiveOrgForMutations: () => (req, res, next) => next(),
        hasPermission: async () => true,
        isSuperAdmin: () => false,
        ...overrides,
    };
    for (const [name, value] of Object.entries(gates)) {
        perms[name] = value;
        auth[name] = value;
    }
}

/**
 * Mount `router` at `path` behind the body parser index.js uses and the
 * terminal error handler, and listen on a free port. `call` sends a request
 * as `user` (default USER; `null` for no session).
 *
 * Also the whole app of a route test whose router takes its dependencies
 * injected (`serve('/', makeSharingRouter({ ... }))`, or an array of routers):
 * no gates or database to replace, a session user per call.
 */
function serve(path, router, /** @type {{ user?: Record<string, unknown> | null, session?: Record<string, unknown> }} */ { user = USER, session = {} } = {}) {
    const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');
    const app = express();
    app.use(express.json({ limit: '20mb' }));
    app.use((req, _res, next) => {
        const who = req.headers['x-test-user'];
        const u = who === 'none' ? null : (who ? JSON.parse(/** @type {string} */ (who)) : user);
        req.session = /** @type {typeof req.session} */ (/** @type {unknown} */ (u
            ? { isAuthenticated: true, user: u, ...session, save: (cb) => cb && cb(), destroy: (cb) => cb && cb() }
            : { save: (cb) => cb && cb(), destroy: (cb) => cb && cb() }));
        next();
    });
    app.use(path, router);
    app.use(terminalErrorHandler);
    const server = http.createServer(app);
    const ready = /** @type {Promise<void>} */ (new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)));

    /**
     * @param {string} method
     * @param {string} url
     * @param {{ body?: unknown, user?: Record<string, unknown> | null, headers?: Record<string, string>, signal?: AbortSignal }} [opts]
     *   `user: null` sends no session; a user object is the session's user.
     */
    async function call(method, url, { body, user: as, headers = {}, signal } = {}) {
        await ready;
        const h = { ...headers };
        if (as !== undefined) h['x-test-user'] = as === null ? 'none' : JSON.stringify(as);
        let payload;
        // A FormData goes as multipart (fetch writes its boundary), for routes whose upload guard reads the file first.
        if (body instanceof FormData) {
            payload = body;
        } else if (body !== undefined) {
            h['content-type'] = 'application/json';
            payload = JSON.stringify(body);
        }
        const res = await fetch(`http://127.0.0.1:${/** @type {import('net').AddressInfo} */ (server.address()).port}${url}`, { method, headers: h, body: payload, signal });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch (err) { log.debug('response body is not JSON, kept as text', err); }
        return { status: res.status, body: json, text, headers: res.headers };
    }

    return {
        call,
        close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
    };
}

/** The shape every schema refusal has: a 400 naming the field, in a sentence. */
function assertRefused(assert, res, path, message) {
    assert.strictEqual(res.status, 400, `expected 400, got ${res.status}: ${res.text}`);
    assert.strictEqual(res.body.code, 'invalid_request');
    if (path) assert.ok(res.body.details.some((d) => d.path === path), `no issue at ${path}: ${JSON.stringify(res.body.details)}`);
    if (message) assert.match(res.body.error, message);
    assert.doesNotMatch(res.body.error, /^(Required$|Expected |Invalid enum value|Invalid input|Invalid type|Unrecognized key|String must|Number must|Array must)/, 'a zod default reached the client');
}

/**
 * A response body as text WITHOUT its correlationId. The id is a random UUID,
 * so it can hold any digits or hex: a leak check over the whole body
 * (`/…|5432/`) fails by chance on a correct answer whose id contains them.
 * @param {{ body?: unknown, text?: string }} res
 */
function textWithoutCorrelationId(res) {
    const body = res.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return String(res.text ?? '');
    const { correlationId: _correlationId, ...rest } = /** @type {Record<string, unknown>} */ (body);
    return JSON.stringify(rest);
}

/**
 * The generic 500 of core/http/terminalErrorHandler.js: its fixed sentence, a
 * correlationId the client can quote, and none of `leaks` anywhere else in
 * the body.
 */
function assertGeneric500(assert, res, leaks) {
    assert.strictEqual(res.status, 500, res.text);
    assert.strictEqual(res.body.error, 'Internal server error');
    assert.ok(res.body.correlationId, 'the client can quote a correlationId');
    if (leaks) assert.doesNotMatch(textWithoutCorrelationId(res), leaks);
}

/**
 * The whole preamble of a validation test in one call: record the database,
 * open the gates (`gates: false` leaves them alone, an object overrides some),
 * THEN load the router — routes destructure the gates when they are required —
 * serve it, and wire the node:test hooks that settle and reset the recording.
 *
 *   const { db, api } = h.routeUnderTest(test, '/api/usage', () => require('./usage'));
 *
 * @param {typeof import('node:test')} test
 * @param {string} path
 * @param {() => unknown} load  requires the router (or the array of routers serve takes)
 * @param {{
 *   answer?: (sql: string, params?: unknown[]) => unknown,
 *   gates?: Record<string, unknown> | false,
 *   user?: Record<string, unknown> | null,
 *   session?: Record<string, unknown>,
 *   pg?: import('@electric-sql/pglite').PGlite,
 * }} [options]  `answer` or `pg` for recordDb, `gates` for openGates, the rest for serve
 */
function routeUnderTest(test, path, load, { answer, pg, gates = {}, ...serveOptions } = {}) {
    const db = recordDb(answer, { pg });
    if (gates !== false) openGates(gates);
    const api = serve(path, load(), serveOptions);
    // A real database is slower than the recording one: a store's boot work can
    // pause longer between two statements, so it gets a longer quiet window.
    test.before(() => db.settle(pg ? 600 : 150));
    test.after(async () => { await api.close(); if (pg) await pg.close(); });
    test.beforeEach(() => db.reset());
    return { db, api };
}

/**
 * In-process dispatch straight into a router, for the validation tests that
 * stub the stores behind it and need no listening socket: a fake req/res pair
 * goes through `router`, and an error it passes on is answered by the terminal
 * error handler the way index.js answers it. Resolves with the `res` (its
 * `statusCode` and `body`); a request no route handles rejects.
 *
 *   const dispatch = h.dispatcher(router, { session: () => ({ user: { id: 'u1' } }) });
 *   const res = await dispatch({ method: 'PUT', url: '/x?limit=5', body: {} });
 *
 * `session` builds the default session, a fresh one per call, because routes
 * write to it (login, MFA, signup); a call may pass its own. The query string
 * is parsed into `req.query`, and `req.path` is the url without it.
 */
function dispatcher(router, { session: makeSession = () => ({ user: { id: 'u1' } }) } = {}) {
    const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');
    return function dispatch({ method, url, body = {}, session }) {
        return new Promise((resolve, reject) => {
            const [pathname, search = ''] = String(url).split('?');
            const query = {};
            for (const [k, v] of new URLSearchParams(search)) query[k] = v;
            const req = /** @type {import('express').Request} */ (/** @type {unknown} */ ({
                method, url, originalUrl: url, path: pathname, query, body, headers: {},
                session: session || makeSession(), get() { return undefined; },
            }));
            const res = {
                statusCode: 200, headersSent: false,
                set() { return this; }, setHeader() {}, cookie() { return this; },
                status(c) { this.statusCode = c; return this; },
                json(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
                send(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
                end() { this.headersSent = true; resolve(this); return this; },
            };
            router(req, /** @type {import('express').Response} */ (/** @type {unknown} */ (res)), (err) => {
                if (!err) return reject(new Error(`fell through: ${method} ${url}`));
                terminalErrorHandler(err, req, /** @type {import('express').Response} */ (/** @type {unknown} */ (res)), (e) => reject(e));
            });
        });
    };
}

/**
 * The `limiterName`s on the chain of `method path` in `router`
 * (utils/perUserRateLimit sets it): a route test asserts its spend limiter
 * is mounted without sending max+1 requests through the real handler.
 * @param {import('express').Router} router
 * @param {string} method  lower case
 * @param {string} path    as registered on the router
 * @returns {string[]}
 */
function limitersOn(router, method, path) {
    const names = [];
    /** @type {{ stack?: Array<{ route?: { path: string, methods: Record<string, boolean>, stack: Array<{ handle?: { limiterName?: string } }> } }> }} */
    const r = /** @type {never} */ (router);
    for (const layer of r.stack || []) {
        if (!layer.route || layer.route.path !== path || !layer.route.methods[method]) continue;
        for (const l of layer.route.stack) if (l.handle && l.handle.limiterName) names.push(l.handle.limiterName);
    }
    return names;
}

module.exports = { USER, recordDb, sessionGated, openGates, serve, routeUnderTest, assertRefused, assertGeneric500, textWithoutCorrelationId, dispatcher, limitersOn };
