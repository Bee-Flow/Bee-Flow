// @typecheck strict
/**
 * Browser Provider — a thin Playwright client over a REMOTE Chromium.
 *
 * The server image no longer bakes in a Chromium binary. Instead, all in-process
 * browser work (PDF export, webpage thumbnails, SPA URL ingestion, and the
 * Tests Studio host-mode fallback) is driven against a long-lived, network-
 * isolated browser container that `pwtRunner.ensureBrowserSingleton()` manages
 * (or an external Playwright server via BROWSER_WS_ENDPOINT).
 *
 * Connection discipline (this is the whole point of the module):
 *   • We hold ONE persistent `chromium.connect()` for the process (`_conn`).
 *   • Each unit of work runs in its own `browser.newContext()` and only the
 *     CONTEXT is closed afterwards.
 *   • We NEVER call `browser.close()` during normal operation — on a
 *     `launchServer` host that would tear down the shared browser for everyone.
 *     Callers therefore never see a raw Browser; they get a context (via
 *     `withContext`) or a context they must close themselves (`newSharedContext`).
 *   • If the connection drops (singleton crashed / respawned), the next call
 *     transparently reconnects (and respawns the container via pwtRunner).
 *
 * Contexts are fully isolated (separate storage/cookies) and cheap, so a single
 * shared browser comfortably serves the low-volume export/thumbnail/ingest load.
 */

const { settingValue } = require('../config/serverSettings/current.mts');
const { bestEffort } = require('../utils/bestEffort');
const { makeResolvedHostScreen, guardContextWebSockets } = require('../core/http/browserRouteGuard');

const DEFAULT_DEPS = {
    pwtRunner: require('./pwtRunner'),
    chromium: () => require('playwright').chromium,
};
let _deps = DEFAULT_DEPS;

const CONNECT_TIMEOUT_MS = parseInt(settingValue('BROWSER_CONNECT_TIMEOUT_MS') || '30000', 10);
// Dev-only escape hatch: launch a browser in-process when no remote backend is
// reachable. Requires a locally-installed browser (absent from the slim image),
// so this is OFF in production and only useful for native `npm start` dev runs.
const ALLOW_LOCAL = process.env.BROWSER_ALLOW_LOCAL_LAUNCH === 'true';
const LOCAL_LAUNCH_ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'];

/** @type {import('playwright').Browser | null} */
let _conn = null;          // persistent connected (or locally-launched) Browser
/** @type {Promise<import('playwright').Browser> | null} */
let _connecting = null;    // in-flight connect promise (dedupes concurrent first use)

function chromium() {
    return _deps.chromium();
}

/**
 * The code every "no browser to render with" failure carries, so a route can
 * answer with a sanitized 503 instead of a generic 500 (or, worse, these
 * operator-facing words). The detail stays in `err.message` for the log.
 */
const BACKEND_UNAVAILABLE = 'browser_backend_unavailable';

/**
 * @param {string} detail
 * @param {unknown} [cause]
 */
function backendUnavailable(detail, cause) {
    const err = new Error(
        `Browser backend unavailable (${detail}). Run the browser sidecar and set BROWSER_WS_ENDPOINT `
        + `to its Playwright server (ws://browser:9222/<path> in the self-host compose files), or mount `
        + `the Docker socket so the server can start the shared browser container itself. `
        + `BROWSER_ALLOW_LOCAL_LAUNCH only works for native dev with a locally installed browser; the `
        + `server image has none.`
    );
    err.code = BACKEND_UNAVAILABLE;
    if (cause) err.cause = cause;
    return err;
}

/**
 * Did this error come from a missing or unreachable browser backend?
 * @param {(Error & { code?: string }) | null | undefined} err
 */
function isBackendUnavailable(err) {
    return !!err && err.code === BACKEND_UNAVAILABLE;
}

async function establish() {
    let endpoint = null;
    try {
        endpoint = await _deps.pwtRunner.getBrowserEndpoint();
    } catch (err) {
        if (!ALLOW_LOCAL) throw backendUnavailable(err.message, err);
        endpoint = null; // fall through to dev-only local launch
    }

    let browser;
    try {
        if (endpoint) {
            browser = await chromium().connect(endpoint, { timeout: CONNECT_TIMEOUT_MS });
        } else {
            browser = await chromium().launch({ headless: true, args: LOCAL_LAUNCH_ARGS });
        }
    } catch (err) {
        // A sidecar that is stopped, or an endpoint with the wrong path, fails
        // here rather than in getBrowserEndpoint.
        throw backendUnavailable(err.message, err);
    }
    // Drop the cached handle the moment the remote browser goes away so the next
    // call reconnects/respawns instead of throwing on a dead socket.
    browser.on('disconnected', () => { if (_conn === browser) _conn = null; });
    return browser;
}

async function getConnection() {
    if (_conn && _conn.isConnected()) return _conn;
    if (_connecting) return _connecting;
    _connecting = establish()
        .then((b) => { _conn = b; return b; })
        .finally(() => { _connecting = null; });
    return _connecting;
}

/**
 * Create a context, retrying ONCE through a fresh connection if the persistent
 * one turns out to be dead (the failure surfaces here, on newContext). The retry
 * deliberately wraps only connection + context creation — never the caller's
 * work — so a bug in the caller is not re-run.
 * @param {import('playwright').BrowserContextOptions} [contextOptions]
 */
async function newContextWithRetry(contextOptions) {
    // Service workers are blocked on every context: a worker registered by a
    // page could answer requests without passing the context's route screen.
    const options = { ...(contextOptions || {}), serviceWorkers: /** @type {'block'} */ ('block') };
    /** @type {import('playwright').BrowserContext} */
    let context;
    try {
        const browser = await getConnection();
        context = await browser.newContext(options);
    } catch (err) {
        _conn = null; // assume the connection is gone; force a clean reconnect
        const browser = await getConnection();
        context = await browser.newContext(options);
    }
    try {
        // context.route does not see WebSockets: every context screens them
        // by host, the same rule its callers apply to http(s) requests.
        await guardContextWebSockets(context, makeResolvedHostScreen());
    } catch (err) {
        try { await context.close(); } catch (closeErr) { bestEffort('services/browserProvider:newContextWithRetry', closeErr); }
        throw err;
    }
    return context;
}

/**
 * Run `fn(context)` against an isolated context on the shared browser, then
 * close the context. The shared browser/connection is left intact.
 *
 * @param {import('playwright').BrowserContextOptions} contextOptions  passed to browser.newContext (viewport,
 *                                 userAgent, deviceScaleFactor, …) — all work
 *                                 over connect().
 * @param {(context: import('playwright').BrowserContext) => Promise<any>} fn
 */
async function withContext(contextOptions, fn) {
    const context = await newContextWithRetry(contextOptions);
    try {
        return await fn(context);
    } finally {
        try { await context.close(); } catch (err) { bestEffort('services/browserProvider:withContext', err); /* ignore */ }
    }
}

/**
 * Hand back an isolated context the CALLER owns. The caller MUST
 * `await context.close()` when done and MUST NOT close the browser. Used by the
 * Tests Studio host-mode fallback, whose explore/agent loops manage their own
 * page/context lifecycle.
 * @param {import('playwright').BrowserContextOptions} [contextOptions]
 */
async function newSharedContext(contextOptions) {
    return newContextWithRetry(contextOptions);
}

/** Pass-through to the underlying remote ws endpoint (rarely needed directly). */
async function getBrowserEndpoint() {
    return _deps.pwtRunner.getBrowserEndpoint();
}

/** Tear down the persistent connection (e.g. on process shutdown). */
async function close() {
    const b = _conn;
    _conn = null;
    if (b) { try { await b.close(); } catch (err) { bestEffort('services/browserProvider:close', err); /* ignore */ } }
}

/**
 * Test seam: swap the runner and the Playwright `chromium` getter, and drop
 * any cached connection. No argument restores the real ones.
 * @param {Partial<typeof DEFAULT_DEPS> | null} [over]
 */
function __setDepsForTests(over = null) {
    _deps = { ...DEFAULT_DEPS, ...(over || {}) };
    _conn = null;
    _connecting = null;
}

module.exports = {
    withContext, newSharedContext, getBrowserEndpoint, close,
    isBackendUnavailable, BACKEND_UNAVAILABLE, __setDepsForTests,
};
