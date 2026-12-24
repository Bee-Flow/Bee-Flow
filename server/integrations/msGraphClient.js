// @typecheck strict
/**
 * Microsoft Graph API Client — Shared helper for Microsoft integrations
 * 
 * Provides an authenticated HTTP client for Microsoft Graph API v1.0.
 * Uses the OAuth2 access token from the session, with automatic
 * token refresh using the refresh token when available.
 * 
 * Pattern mirrors the Google integrations' `createXxxClient()` approach,
 * but uses fetch + Bearer token instead of the Google SDK.
 */

const { fetchFixedEndpoint } = require('../utils/fixedEndpointFetch.mts');
const { loadConfig, microsoftRefreshScope } = require('../auth/permissions');
const log = require('../telemetry/log');
const { parseRetryAfter, backoffDelay, sleep, isReplayableBody } = require('../core/http/retryAfter');
const { bestEffort, fallback } = require('../utils/bestEffort');

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

/**
 * The session fields the Graph client reads and writes (an Express session or an automation's vault session).
 * `graphUserPath` (`/users/<object id>`) makes the Teams meeting-notes helpers address that user instead of
 * `/me` (teamsArtifacts graphUserBase); `appOnly` marks an application-token session (no refresh token).
 * The Graph client itself reads neither.
 * @typedef {{ microsoftConnector?: boolean, accessToken?: string, refreshToken?: string | null, oauthScope?: string, oauthConnectionId?: string, save?: () => void, graphUserPath?: string, appOnly?: boolean }} MsSession
 * @typedef {Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }} GraphRequestOptions
 */

// ── Throttling ─────────────────────────────────────────────────────────
//
// Graph throttles per app and per mailbox (Outlook: 10,000 requests per 10
// minutes, 4 at once) and answers 429 with a Retry-After in seconds; Graph's
// guidance is to wait exactly that long and send again, and to back off
// exponentially when there is no header
// (https://learn.microsoft.com/en-us/graph/throttling). A 429 was never
// processed, so sending it again is safe for every method, a sendMail too.
// A 503 or 504 may have been: those are only sent again for GET and HEAD,
// never for a POST that sends mail, books a meeting or deletes a row.
//
// How long to wait is bounded by who may still be waiting. A read waits at
// most 30 seconds in all. A write waits at most once, and only when Graph asks
// for 5 seconds or less: a person who clicked Send and saw nothing for a
// minute clicks again, and the first mail, still waiting here, would then go
// out as a second one.
const GRAPH_MAX_RETRIES = 3;
const GRAPH_MAX_WAIT_MS = 30_000;
const GRAPH_WRITE_MAX_WAIT_MS = 5_000;
const RESENDABLE_ON_5XX = new Set(['GET', 'HEAD']);
let wait = sleep;

/**
 * Test hook: replace the throttling sleep (returns the restore function).
 * @param {(ms: number, signal?: AbortSignal | null) => Promise<void>} fn
 */
function _setSleepForTests(fn) {
    const previous = wait;
    wait = fn || sleep;
    return () => { wait = previous; };
}

/**
 * @param {number} status
 * @param {string} method
 */
function isThrottled(status, method) {
    if (status === 429) return true;
    return (status === 503 || status === 504) && RESENDABLE_ON_5XX.has(method);
}

/**
 * A browser session may outlive its separately connected mailbox. Check the
 * vault before any Graph operation, including direct tool and calendar calls.
 * @param {MsSession} session
 * @returns {Promise<MsSession>}
 */
async function currentConnector(session) {
    const current = await require('../auth/microsoftSessionHydration').resolveMicrosoftSession(session);
    if (!current?.accessToken) throw new Error('NOT_CONNECTED');
    return current;
}

/**
 * Refresh the Microsoft OAuth access token using the refresh token.
 * Returns the new access token (and updates the session).
 *
 * @param {MsSession} session
 */
async function refreshAccessToken(session) {
    if (session?.microsoftConnector) session = await currentConnector(session);
    const config = await loadConfig();
    // The app the session signed in through: the primary, or an additional
    // tenant (session.oauthConnectionId). A refresh token is bound to its app
    // registration, so refreshing with the primary's credentials would fail.
    const providerConfig = require('../auth/oauth/microsoftConnections.mts').microsoftCredentialsFor(config, session?.oauthConnectionId);

    if (!providerConfig) {
        throw new Error('Microsoft OAuth not configured');
    }

    const refreshToken = session?.refreshToken;
    if (!refreshToken) {
        throw new Error('No refresh token available — user must re-authenticate with Microsoft');
    }

    const tenantId = providerConfig.tenantId;
    const tokenUrl = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`;

    const response = await fetchFixedEndpoint(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            client_id: providerConfig.clientId,
            client_secret: providerConfig.clientSecret,
            // What was granted, not what we happen to know about — see
            // microsoftRefreshScope in auth/permissions.js.
            scope: microsoftRefreshScope(session?.oauthScope),
        }).toString(),
    });

    if (!response.ok) {
        const errorText = await response.text();
        log.error('[MSGraph] Token refresh failed:', errorText);
        throw new Error('Microsoft token refresh failed — user must re-authenticate');
    }

    const tokenData = /** @type {{ access_token?: string, refresh_token?: string }} */ (await response.json());

    // Update session tokens
    if (tokenData.access_token) {
        session.accessToken = tokenData.access_token;
    }
    if (tokenData.refresh_token) {
        session.refreshToken = tokenData.refresh_token;
    }
    session.save?.();

    return tokenData.access_token;
}

/**
 * The raw request: bearer + ONE refresh-and-retry on 401, nothing else.
 * Returns the fetch Response untouched — status, headers and body are the
 * caller's to read. This is what a caller needs when the HTTP status IS the
 * answer (412 = the file moved under an If-Match, 423 = locked, 404 = gone),
 * or when the body is bytes rather than JSON (PUT …/content with a Buffer,
 * the workbook PATCH calls that carry a `workbook-session-id`). graphFetch
 * below is this plus JSON defaults and the historical "throw a message"
 * error shape its callers pin.
 *
 * No Content-Type is set here: a Buffer body without one lets Graph type the
 * item by its extension, and a JSON caller sets its own.
 *
 * @param {string} path - API path (e.g. '/me/drive') or an absolute Graph URL
 * @param {MsSession} session - session-shaped object with accessToken/refreshToken
 * @param {GraphRequestOptions} [options] - fetch options (method, body, headers, signal, …)
 * @returns {Promise<Response>}
 */
async function graphRequest(path, session, options = {}) {
    if (session?.microsoftConnector) session = await currentConnector(session);
    return requestWithGrant(path, session, options);
}

/**
 * @param {string} path
 * @param {MsSession} session
 * @param {GraphRequestOptions} options
 */
async function requestWithGrant(path, session, options) {
    if (!session?.accessToken) {
        throw new Error('NOT_CONNECTED');
    }

    const url = path.startsWith('http') ? path : `${GRAPH_BASE}${path}`;

    /**
     * @param {string | undefined} token
     */
    const doFetch = async (token) => {
        const headers = {
            'Authorization': `Bearer ${token}`,
            ...(options.headers || {}),
        };
        // Bounds the wait for the answer, not the body: a file download may take longer.
        return fetchFixedEndpoint(url, { timeoutPhase: 'headers', ...options, headers });
    };

    // One refresh-and-retry on 401 per call, wherever the 401 comes.
    let refreshed = false;
    const refreshAndResend = async () => {
        refreshed = true;
        try {
            const newToken = await refreshAccessToken(session);
            return await doFetch(newToken);
        } catch (refreshErr) {
            log.error('[MSGraph] Token refresh failed:', /** @type {Error} */ (refreshErr).message);
            throw new Error('NOT_CONNECTED');
        }
    };

    // First attempt
    let response = await doFetch(session.accessToken);
    if (response.status === 401) response = await refreshAndResend();

    // Throttled: wait as long as Graph asks (within the bounds above), then
    // send again. The last answer comes back untouched either way: callers
    // read 412/423/429 off it.
    const method = String(options.method || 'GET').toUpperCase();
    const isRead = RESENDABLE_ON_5XX.has(method);
    let waited = 0;
    for (let attempt = 0; attempt < GRAPH_MAX_RETRIES && isThrottled(response.status, method) && isReplayableBody(options.body); attempt++) {
        const delay = backoffDelay(attempt, { retryAfterMs: parseRetryAfter(response.headers?.get?.('retry-after')), maxMs: GRAPH_MAX_WAIT_MS });
        if (!isRead && (attempt > 0 || delay > GRAPH_WRITE_MAX_WAIT_MS)) break;
        if (waited + delay > GRAPH_MAX_WAIT_MS) break;
        waited += delay;
        await response.body?.cancel?.().catch((e) => bestEffort('integrations/msGraphClient:graphRequest', e));
        await wait(delay, options.signal || null);
        response = await doFetch(session.accessToken);
        // The token may have run out while we waited.
        if (response.status === 401 && !refreshed) response = await refreshAndResend();
    }

    return response;
}

/**
 * Make an authenticated request to the Microsoft Graph API.
 * Automatically retries once with a refreshed token on 401.
 * 
 * @param {string} path - API path (e.g. '/me/messages')
 * @param {MsSession} session - Express session with accessToken/refreshToken
 * @param {GraphRequestOptions} [options] - fetch options (method, body, headers, etc.)
 * @returns {Promise<any>} Parsed JSON response (arbitrary Graph JSON, shaped per endpoint by each caller)
 */
async function graphFetch(path, session, options = {}) {
    // JSON by default; a caller's own Content-Type (spread after) still wins,
    // exactly as before graphRequest was split out.
    const response = await graphRequest(path, session, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            ...(options.headers || {}),
        },
    });

    if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        let errorMsg = `Microsoft Graph API error: ${response.status}`;
        /** @type {string | null} */
        let graphCode = null;
        try {
            const parsed = JSON.parse(errorBody);
            errorMsg = parsed.error?.message || errorMsg;
            graphCode = typeof parsed.error?.code === 'string' ? parsed.error.code : null;
        } catch (_) { fallback('integrations/msGraphClient:graphFetch', _); /* error body is not JSON, keep the status-based message */ }
        // The message stays what callers have always matched on. Graph's status
        // and code ride along under their own names (not `status`, which the
        // terminal error handler would read as "show this to the client") for
        // callers that must tell a 403 from a 404: a shared mailbox
        // (core/integrations/outlookMailbox.mts mapGraphMailboxError).
        const err = /** @type {Error & { graphStatus?: number, graphCode?: string | null }} */ (new Error(errorMsg));
        err.graphStatus = response.status;
        err.graphCode = graphCode;
        throw err;
    }

    // Handle 202 Accepted / 204 No Content (empty body responses)
    // e.g., sendMail returns 202, DELETE returns 204
    if (response.status === 202 || response.status === 204) {
        return { success: true };
    }

    return await response.json();
}

/** Requests per Graph JSON batch (Graph's limit). */
const GRAPH_BATCH_MAX = 20;
/** Sends of one batched GET, the first included. */
const GRAPH_BATCH_ATTEMPTS = 4;
const GRAPH_RELATIVE_URL = /^\/[^\s]*$/;

/**
 * Many Graph GETs in as few requests as possible: JSON batching, 20 per
 * POST /$batch (https://learn.microsoft.com/en-us/graph/json-batching).
 *
 * The batch itself answers 200 even when requests in it were throttled, so
 * every response is judged on its own: a 429 (or a 503/504: these are GETs)
 * goes into the next batch after the longest Retry-After among them;
 * anything else is final. Responses may come back in any order and are
 * matched by id. GETs only: a write in a batch that half-fails cannot be
 * retried safely, and nothing here needs one.
 *
 * Saves round trips, not throttling budget: each request in a batch still
 * counts against the mailbox's limit, and Graph runs at most four of a
 * mailbox's requests at once.
 *
 * @param {MsSession} session - Microsoft session (refreshed in place on 401)
 * @param {Array<{ id: string, url: string, headers?: Object }>} requests - `url` relative to
 *   the version root, e.g. `/me/messages/<id>?$select=subject`
 * @param {{ signal?: AbortSignal | null }} [opts]
 * @returns {Promise<Map<string, { status: number, headers: Object, body: any }>>} one entry per
 *   request id; a request Graph never answered has status 0
 */
async function graphBatch(session, requests, { signal = null } = {}) {
    const seen = new Set();
    for (const r of requests) {
        if (!r || typeof r.id !== 'string' || !r.id || seen.has(r.id)) throw new Error('graphBatch: every request needs its own id');
        seen.add(r.id);
        if (typeof r.url !== 'string' || !GRAPH_RELATIVE_URL.test(r.url)) throw new Error(`graphBatch: invalid url for ${r.id}`);
    }
    const results = new Map();
    for (let i = 0; i < requests.length; i += GRAPH_BATCH_MAX) {
        let pending = requests.slice(i, i + GRAPH_BATCH_MAX);
        for (let attempt = 0; pending.length > 0; attempt++) {
            const answer = await graphFetch('/$batch', session, {
                method: 'POST',
                body: JSON.stringify({
                    requests: pending.map(r => ({ id: r.id, method: 'GET', url: r.url, ...(r.headers ? { headers: r.headers } : {}) })),
                }),
                ...(signal ? { signal } : {}),
            });
            const byId = new Map((answer?.responses || []).map((/** @type {{ id?: string, status: number, headers?: Record<string, string>, body?: unknown }} */ res) => [String(res.id), res]));
            /** @type {{ id: string; url: string; headers?: Object; }[]} */
            const again = [];
            /** @type {number | null} */
            let retryAfterMs = null;
            for (const r of pending) {
                const res = byId.get(r.id);
                const headers = Object.fromEntries(Object.entries(res?.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
                if ((!res || isThrottled(res.status, 'GET')) && attempt + 1 < GRAPH_BATCH_ATTEMPTS) {
                    again.push(r);
                    const ms = parseRetryAfter(headers['retry-after']);
                    if (ms !== null) retryAfterMs = Math.max(retryAfterMs ?? 0, ms);
                    continue;
                }
                results.set(r.id, res ? { status: res.status, headers, body: res.body } : { status: 0, headers: {}, body: null });
            }
            if (again.length === 0) break;
            await wait(backoffDelay(attempt, { retryAfterMs, maxMs: GRAPH_MAX_WAIT_MS }), signal);
            if (signal?.aborted) throw new Error('Run cancelled');
            pending = again;
        }
    }
    return results;
}

/**
 * Check if the current session is connected to Microsoft.
 * @param {{ accessToken?: string | null, oauthProvider?: string | null } | null | undefined} session
 */
function isMicrosoftConnected(session) {
    return !!(session?.accessToken && session?.oauthProvider === 'microsoft');
}

module.exports = {
    graphFetch,
    graphRequest,
    graphBatch,
    GRAPH_BATCH_MAX,
    _setSleepForTests,
    refreshAccessToken,
    isMicrosoftConnected,
    GRAPH_BASE,
};
