/** @typedef {import('../core/automationModel/dslFilters').DslFilter} DslFilter */
// @typecheck
/**
 * Trigger Bus — fans incoming app events into matching automation runs.
 *
 * dispatchEvent({ provider, event, payload, userId? })
 *   - finds matching automation_event_subscriptions rows
 *   - applies any per-subscription filter
 *   - calls automationRunner.executeAutomation(...) for each match
 *
 * Also owns:
 *   - runPollingPass()             : polling-mode subscriptions
 *   - renewExpiringSubscriptions() : MS Graph subscription refresh
 *
 * The hand-written pollers live in ./triggerBus/pollers/ (gmail,
 * googleCalendar, googleDrive, nextcloud), the MS Graph subscription
 * lifecycle in ./triggerBus/msGraphSubscriptions.js, failure escalation in
 * ./triggerBus/escalation.js and the latest-match lookups in
 * ./triggerBus/latestMatch.js. This file keeps the polling pass, the
 * declaration-driven source runner, loadSession and the shared state those
 * modules read through `ctx` (below).
 */

const REAL_AUTOMATION_STORE = require('../stores/automationStore');
// `let` only for _setDepsForTests (bottom of this file); production never reassigns it.
let automationStore = REAL_AUTOMATION_STORE;
const { applyDslFilter } = require('./triggers/dslFilters');

// §WS5 — matchers + dispatch live in ./triggerBus/{filters,dispatch}.js.
const { matchGmailMailFilter, matchGmailLabelFilter, matchCalendarChangedFilter, matchCalendarUpcomingFilter, matchDriveFileNewFilter, matchNextcloudFileFilter, matchNextcloudShareFilter, matchNextcloudShareGenericFilter, matchNextcloudActivityFilter, matchNextcloudNotificationFilter, matchNextcloudCommentFilter, matchNextcloudTagFilter, matchSupportTicketResolvedFilter, matchNextcloudCalendarFilter, matchNextcloudCalendarUpcomingFilter, matchNextcloudDeckCardFilter, matchNextcloudDeckCardMovedFilter, matchNextcloudTalkMessageFilter, matchNextcloudTaskFilter, matchNextcloudUserStatusFilter } = require('./triggerBus/filters');
const { dispatchEvent, dispatchToSubscription, dispatchSupportEvent } = require('./triggerBus/dispatch');
const { makePassCtx } = require('./triggerSources/pollDiff');
const log = require('../telemetry/log');
const { createGmailPollers } = require('./triggerBus/pollers/gmail');
const { createGoogleCalendarPollers } = require('./triggerBus/pollers/googleCalendar');
const { createGoogleDrivePollers } = require('./triggerBus/pollers/googleDrive');
const { createNextcloudPollers, _ncNormaliseActivity } = require('./triggerBus/pollers/nextcloud');
const { withNcVisibility } = require('./triggerBus/ncVisibilityWiring');
const { POLL_FAILURE_THRESHOLD, FAILING_POLL_INTERVAL_MS, escalateSubscriptionFailure: escalateWithCtx } = require('./triggerBus/escalation');
const { getPublicBaseUrl, buildClientState, provisionSubscription, revokeSubscription, renewExpiringSubscriptions: renewWithCtx } = require('./triggerBus/msGraphSubscriptions');
const latestMatch = require('./triggerBus/latestMatch');
const { fallback } = require('../utils/bestEffort');
const { integrationClient } = require('../core/integrations/integrationClients');
const { mapWithConcurrency } = require('../utils/concurrencyUtil');
const { envInt } = require('../utils/envNumber.mts');

// Test seam (_setDepsForTests): the credential lookups, the Google client
// factory and the per-subscription dispatcher the polling pass goes through,
// so a test drives runPollingPass against fakes without touching the module
// cache. Modules stay lazily required, as they were inline.
const DEFAULT_DEPS = {
    userStore: () => require('../stores/userStore'),
    automationAuth: () => require('../auth/automationAuth'),
    googleClient: () => integrationClient('google'),
    gmailTools: () => integrationClient('gmail'),
    dispatchToSubscription: () => dispatchToSubscription,
    mayReadSource: require('./triggerBus/sourceAccess.mts').mayReadSource,
};
let _deps = { ...DEFAULT_DEPS };

/**
 * Gmail-aware mail.new filter. The shallow `matchFilter` above is fine
 * for app events with stable scalar payloads (msgraph webhooks, GitHub
 * push events) but Gmail's enriched payload — `from` is a header like
 * `"Boss Smith <boss@example.com>"`, `labelIds` is an array, `subject`
 * needs substring match — needs richer semantics.
 *
 * Supported filter fields (all optional; ALL specified fields must
 * match — AND across keys, OR within an array on a single key):
 *
 *   from              string, substring (case-insensitive). Matches the
 *                     raw From header so "boss@example.com" hits when
 *                     the header is "Boss Smith <boss@example.com>".
 *   to                same, against the To header.
 *   cc                same, against the Cc header.
 *   subjectContains   string, substring on Subject (case-insensitive).
 *   subjectRegex      string, JS regex against Subject. Capped at 200
 *                     chars; invalid patterns silently fail-closed (no
 *                     match), so a typo can't fire on every email.
 *   labelIds          string[]; match if the message has ANY of these.
 *   excludeLabelIds   string[]; match only if the message has NONE.
 *   hasAttachment     boolean; matches when the enriched payload has at
 *                     least one entry in `attachments[]`. Falls back to the
 *                     HAS_ATTACHMENT system label for legacy payloads.
 *   excludeFromSelf   boolean; drops messages the user sent themselves
 *                     (uses the SENT system label).
 *   maxAgeMinutes     number; drops messages whose Date header is older
 *                     than N minutes. Useful as a freshness cap so a
 *                     paused poller doesn't flood the user with backlog
 *                     when it resumes.
 */

// ── Polling pass (Gmail history, Calendar syncToken) ────

// A silent push-only subscription cannot be recovered by polling. Keep it
// out of the due window, but retain the hand-written backstops (Graph, NC).
function pushOnlyEvents() {
    const keys = [];
    for (const source of require('./triggerSources').listTriggerSources()) {
        for (const event of source.events || []) {
            if (event.source?.kind === 'push' && !POLLERS[source.id]?.[event.id]) keys.push(`${source.id}:${event.id}`);
        }
    }
    return keys;
}

async function runPollingPass() {
    const subs = await automationStore.getPollingSubscriptions({
        olderThanMs: 60_000, failureThreshold: POLL_FAILURE_THRESHOLD, failingPollIntervalMs: FAILING_POLL_INTERVAL_MS,
        limit: envInt('AUTOMATION_POLL_BATCH_SIZE', 250, { min: 1, max: 500 }),
        pushOnly: pushOnlyEvents(),
    });
    if (subs.length > 0) {
        log.info(`[TriggerBus] poll tick — ${subs.length} due subscription(s)`);
    }
    // Shared across the whole pass: identical tool calls collapse into one,
    // entitlements resolve once per user, and a call budget caps blast radius.
    const passCtx = makePassCtx({ toolBudget: MAX_SOURCE_TOOL_CALLS_PER_PASS });
    // Serialize one account's polls (shared credentials and per-account
    // quotas), with a bounded number of independent accounts in flight.
    // Polling still runs under the existing cluster-wide advisory lock.
    const groups = new Map();
    for (const sub of subs) {
        if (!groups.has(sub.userId)) groups.set(sub.userId, []);
        groups.get(sub.userId).push(sub);
    }
    const concurrency = envInt('AUTOMATION_POLL_CONCURRENCY', 6, { min: 1, max: 24 });
    await mapWithConcurrency([...groups.values()], concurrency, async group => {
        let session;
        for (const sub of group) {
            try {
                const handler = POLLERS[sub.provider]?.[sub.eventType];
                if (typeof handler === 'function') {
                    if (session === undefined) session = await loadSession(sub.userId);
                    await pollSubscription(sub, session, handler);
                } else {
                    await runDeclaredSource(sub, passCtx);
                }
            } catch {
                // Advance the due-time even on failure. A broken account must
                // not monopolise the head of the polling window. Provider
                // errors can include mailbox addresses, URLs and tokens.
                await markPollFailure(sub, 'source unavailable');
            }
        }
    });
}

async function markPollFailure(sub, reason) {
    log.warn(`[TriggerBus] poll failed for sub ${sub.id}: ${reason}`);
    await automationStore.updateSubscription(sub.id, { lastPolledAt: new Date().toISOString() })
        .catch(() => log.warn(`[TriggerBus] could not stamp lastPolledAt for sub ${sub.id}`));
    await escalateSubscriptionFailure(sub, POLL_FAILURE_THRESHOLD, reason);
}

async function pollSubscription(sub, session, handler) {
    if (!session) return markPollFailure(sub, 'no credentials');
    const allowed = sub.coworkScheduleId
        ? await require('../core/cowork/mailAccess.mts').mayPollCoworkMail(sub, session)
        : await _deps.mayReadSource(sub, session);
    if (!allowed) return markPollFailure(sub, 'integration no longer available');
    const events = await handler(sub, session);
    // Each subscription discovers events since its own cursor. Only deliver
    // to that subscription, never to all siblings on the same event.
    for (const payload of events) {
        _deps.dispatchToSubscription()(sub, { provider: sub.provider, event: sub.eventType, payload });
    }
    if (events.length) log.info(`[TriggerBus] sub ${sub.id} (${sub.provider}.${sub.eventType}) → ${events.length} event(s)`);
    await automationStore.updateSubscription(sub.id, { lastPolledAt: new Date().toISOString() });
    await automationStore.resetSubscriptionFailures(sub.id);
}

// Ceiling on external calls per pass regardless of how many subscriptions are
// due. The per-pass cache already collapses siblings that poll the same tool
// with the same arguments; this is the backstop.
const MAX_SOURCE_TOOL_CALLS_PER_PASS = envInt('AUTOMATION_SOURCE_POLL_MAX_CALLS', 40, { min: 1 });
const _noProducerLogged = new Set();

/**
 * Poll one subscription whose events come from a trigger-source declaration
 * rather than a hand-written poller.
 */
async function runDeclaredSource(sub, passCtx) {
    const stamp = () => automationStore.updateSubscription(sub.id, { lastPolledAt: new Date().toISOString() });
    const { getEventDef } = require('./triggerSources');
    const eventDef = getEventDef(sub.provider, sub.eventType);

    if (!eventDef || eventDef.source?.kind !== 'poll_diff') {
        // Stamping matters: the old code `continue`d without it, so this row
        // came back every 30s and logged the same line forever.
        const key = `${sub.provider}.${sub.eventType}`;
        if (!_noProducerLogged.has(key)) {
            _noProducerLogged.add(key);
            log.warn(`[TriggerBus] no producer for ${key} (sub ${sub.id}) — this subscription cannot fire`);
        }
        await stamp();
        return;
    }

    if (!await _deps.mayReadSource(sub, null)) return markPollFailure(sub, 'integration no longer available');
    const { runPollDiff, BudgetExhausted } = require('./triggerSources/pollDiff');
    let outcome;
    try {
        outcome = await runPollDiff(sub, eventDef, passCtx);
    } catch (e) {
        if (e instanceof BudgetExhausted) {
            // A busy pass is not a broken subscription — never escalate it, or
            // users get "your trigger is failing" after five busy ticks.
            log.warn(`[TriggerBus] source poll budget exhausted; deferring sub ${sub.id}`);
            return;
        }
        throw e;
    }

    for (const ev of outcome.events) {
        _deps.dispatchToSubscription()(sub, { provider: sub.provider, event: sub.eventType, payload: ev });
    }
    if (outcome.events.length) {
        log.info(`[TriggerBus] sub ${sub.id} (${sub.provider}.${sub.eventType}) → ${outcome.events.length} event(s)`);
    }
    await stamp();
    if (outcome.skipped === 'no_capability') {
        await escalateSubscriptionFailure(sub, POLL_FAILURE_THRESHOLD, 'integration no longer available');
    } else if (!outcome.skipped) {
        await automationStore.resetSubscriptionFailures(sub.id);
    }
}

/**
 * Resolve the session-shaped credentials a polling handler needs.
 *
 * Source order:
 *   1. automationAuth vault (`automation_credentials` table) — long-lived,
 *      auto-refreshing tokens. Works for users who connected after the
 *      vault feature shipped.
 *   2. user_sessions row — same store the chat path uses via `req.session`.
 *      This is the canonical source for users who connected before the
 *      vault existed; their tokens never landed in automation_credentials.
 *
 * Both paths return the same shape: `{ accessToken, refreshToken,
 *   oauthProvider, automationProviders, _source }`. The `_source` tag lets
 * the diagnose endpoint show the user where their credentials came from
 * ("vault" / "session") so they understand whether the Integrations page
 * needs a re-connect.
 *
 * Note: the user_sessions fallback is not gated by a flag — when a user has working chat-side Gmail tokens
 * but an empty vault, we should ALWAYS use them rather than silently
 * failing the trigger. The trade-off: when their browser session expires,
 * the poller goes dark until they sign in again. Opportunistic vault
 * migration is a separate, future cleanup.
 * @param {string} userId
 */
async function loadSession(userId) {
    // Connector-bound users authenticate to NC via the ExApp reverse proxy
    // (HMAC-signed, no bearer token). Resolve their instance binding up front
    // so it can be merged into whichever credential path wins below. Without
    // it, nextcloudClient.resolveAuth has nothing to route through AND the
    // polling pass skips them entirely (loadSession → null → "no credentials"),
    // so every NC poller stays dark for the primary hosting model. getUser
    // returns raw columns, so the uid is `nc_uid` (snake_case).
    let connectorFields = null;
    try {
        const userStore = _deps.userStore();
        const u = await userStore.getUser(userId).catch((e) => fallback('automation/triggerBus:loadSession', e, null));
        if (u && u.provider === 'nextcloud_connector') {
            connectorFields = {
                connectorOrgId: u.organizationId || null,
                connectorNcUid: u.nc_uid || null,
                user: { id: userId, provider: 'nextcloud_connector', organizationId: u.organizationId || null, ncUid: u.nc_uid || null },
            };
        }
    } catch (err) { fallback('automation/triggerBus:loadSession#2', err); /* non-fatal — fall through to token paths */ }

    // 1) Vault first.
    try {
        const automationAuth = _deps.automationAuth();
        const built = await automationAuth.buildUserAuth(userId, {
            enabledIntegrations: ['gmail', 'google-calendar', 'google-drive', 'google-docs', 'google-contacts', 'google-keep', 'google-groups', 'outlook', 'ms-calendar', 'onedrive', 'ms-contacts', 'nextcloud', 'nextcloud-calendar', 'nextcloud-contacts'],
        });
        if (built && built.accessToken) {
            return {
                accessToken: built.accessToken,
                refreshToken: built.refreshToken,
                oauthProvider: built.oauthProvider,
                automationProviders: built.automationProviders || {},
                _source: 'vault',
                // Merge connector binding so hybrid users (connector NC +
                // OAuth Google) can call both kinds of tool in one automation.
                ...(connectorFields || {}),
            };
        }
    } catch (err) {
        log.warn(`[TriggerBus] vault session lookup failed for user ${userId}: ${/** @type {Error} */ (err).message}`);
    }

    // 1.5) Connector-bound users have no bearer token — return the connector
    // identity directly so resolveAuth routes through /nc/* and the polling
    // pass actually runs their NC triggers.
    if (connectorFields) {
        return { ...connectorFields, automationProviders: {}, _source: 'connector' };
    }

    // 2) user_sessions fallback. Same shape as req.session for the chat path:
    //    { user: { id, ... }, accessToken, refreshToken, oauthProvider, ... }
    //    (connector-bound users already returned above at step 1.5.)
    const { pool } = require('../db');
    try {
        const { rows } = await pool.query(
            `SELECT sess FROM user_sessions
             WHERE sess::jsonb -> 'user' ->> 'id' = $1 AND expire > NOW()
             ORDER BY expire DESC LIMIT 1`, [userId],
        );
        if (!rows[0]) return null;
        const sess = typeof rows[0].sess === 'string' ? JSON.parse(rows[0].sess) : rows[0].sess;
        if (!sess?.accessToken) return null;
        return {
            accessToken: sess.accessToken,
            refreshToken: sess.refreshToken || null,
            oauthProvider: sess.oauthProvider || null,
            automationProviders: sess.automationProviders || {},
            _source: 'session',
        };
    } catch (e) {
        log.warn(`[TriggerBus] user_sessions fallback failed for user ${userId}: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

// What the extracted modules (pollers, escalation, MS Graph renewal, latest
// match) need is handed to them here, so they stay leaves (scc-ratchet). Every
// getter is read at call time (_setDepsForTests swaps automationStore and _deps
// after load); the provider clients come from the registry integrations/ fills.
const ctx = {
    store: () => automationStore, coworkStore: () => require('../stores/coworkStore'),
    googleClient: () => _deps.googleClient(),
    gmailTools: () => _deps.gmailTools(),
    nextcloudActivityTools: () => integrationClient('nextcloudActivity'),
    nextcloudNotificationsTools: () => integrationClient('nextcloudNotifications'),
    nextcloudCalendarTools: () => integrationClient('nextcloudCalendar'), nextcloudMailTools: () => integrationClient('nextcloudMail'),
    ncScopeGuard: () => require('../core/integrations/ncScopeGuard'),
    notificationStore: () => require('../stores/notificationStore'),
    loadSession: (userId) => loadSession(userId),
    mayReadSource: (sub, session) => _deps.mayReadSource(sub, session),
    microsoftSession: (session, userId, opts) => require('../auth/microsoftSessionHydration').resolveMicrosoftSession(session, userId, opts),
    msGraphClient: () => integrationClient('msGraph'),
    escalate: (sub, threshold, errorMsg) => escalateSubscriptionFailure(sub, threshold, errorMsg),
};

/** @param {number} threshold @param {string} errorMsg */
function escalateSubscriptionFailure(sub, threshold, errorMsg) {
    return escalateWithCtx(ctx, sub, threshold, errorMsg);
}

const POLLERS = {
    gmail: createGmailPollers(ctx),
    'google-calendar': createGoogleCalendarPollers(ctx),
    'google-drive': createGoogleDrivePollers(ctx),
    nextcloud: createNextcloudPollers(ctx),
    msgraph: { ...require('./triggerBus/pollers/msGraphMail.mts').createMsGraphPollers(ctx), ...require('./triggerBus/pollers/msGraphDrive.mts').createMsGraphDrivePollers(ctx) }, // mail.new (shared mailbox, no push); OneDrive file.* from the delta feed
};

function renewExpiringSubscriptions() {
    return renewWithCtx(ctx);
}

function fetchLatestGmailMatch(userId, filter) {
    return latestMatch.fetchLatestGmailMatch(ctx, userId, filter);
}

/**
 * @param {string} event
 * @param {DslFilter | null} filter
 */
function fetchLatestNextcloudMatch(userId, event, filter) {
    return latestMatch.fetchLatestNextcloudMatch(ctx, userId, event, filter);
}

/**
 * Test seam: replace any of `automationStore` (the module), `userStore`,
 * `automationAuth`, `googleClient` (getters returning the module) and
 * `dispatchToSubscription` (a getter returning the function). No argument
 * restores the real ones.
 * @param {any} [over]
 */
function _setDepsForTests(over = null) {
    const { automationStore: store, ...rest } = over || {};
    automationStore = store || REAL_AUTOMATION_STORE;
    _deps = { ...DEFAULT_DEPS, ...rest };
}

module.exports = {
    _setDepsForTests,
    dispatchToSubscription,
    dispatchEvent: withNcVisibility(dispatchEvent, (uid) => loadSession(uid)), // + the Nextcloud visibility checker
    dispatchSupportEvent,
    runPollingPass,
    renewExpiringSubscriptions,
    provisionSubscription,
    revokeSubscription,
    buildClientState,
    getPublicBaseUrl,
    fetchLatestGmailMatch,
    fetchLatestNextcloudMatch,
    loadSession,
    _ncNormaliseActivity,
    // Matchers — exported for unit testing + so other server code can
    // re-use them (e.g. a future Diagnose endpoint that wants to show
    // "would this filter match this sample payload?").
    matchGmailMailFilter,
    matchGmailLabelFilter,
    matchCalendarChangedFilter,
    matchCalendarUpcomingFilter,
    matchDriveFileNewFilter,
    matchNextcloudFileFilter,
    matchNextcloudShareFilter,
    matchNextcloudShareGenericFilter,
    matchNextcloudActivityFilter,
    matchNextcloudNotificationFilter,
    matchNextcloudCommentFilter,
    matchNextcloudTagFilter,
    matchSupportTicketResolvedFilter,
    matchNextcloudCalendarFilter,
    matchNextcloudCalendarUpcomingFilter,
    matchNextcloudDeckCardFilter,
    matchNextcloudDeckCardMovedFilter,
    matchNextcloudTalkMessageFilter,
    matchNextcloudTaskFilter,
    matchNextcloudUserStatusFilter,
    applyDslFilter,
};
