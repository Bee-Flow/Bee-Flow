// @typecheck
/**
 * MS Graph subscriptions: provision on activate, revoke on deactivate, renew
 * before expiry. Extracted verbatim from ../triggerBus.js.
 *
 * Only the renewal pass takes `ctx` (the object triggerBus.js builds: the
 * current automationStore, loadSession and the failure escalation), so this
 * module stays a leaf of the server's import cycle.
 */

const { fetchFixedEndpoint } = require('../../utils/fixedEndpointFetch.mts');
const log = require('../../telemetry/log');
const { RENEW_FAILURE_THRESHOLD } = require('./escalation');

// ── MS Graph subscription provisioning ──────────────────
//
// Until now the inbound `/events/msgraph` route existed but no code created
// the corresponding subscriptions at MS Graph itself, so events never
// arrived. provisionSubscription POSTs to /v1.0/subscriptions on activate;
// revokeSubscription DELETEs it on deactivate so we don't leak orphan
// subscriptions when an automation is paused or removed.
//
// Both helpers are best-effort: a provisioning failure is logged and the
// row is left without an externalRef so the caller can fall back to polling
// (or, if the eventType has no polling handler, raise it as an activation
// warning). Throws are converted to return values to keep callers simple.

// A drive root subscription takes only `updated` ("Drive root item and list
// change notifications support only the updated changeType", subscription
// resource type, Graph v1.0) and names no item. So file.new subscribes to
// `updated` like file.changed, and whether a file is NEW is decided from the
// drive's delta feed (pollers/msGraphDrive.mts), never from the notification.
/** @type {Record<string, { resource: string; changeType: string; drive?: boolean }>} */
const MSGRAPH_RESOURCE_MAP = {
    'mail.new':       { resource: "me/mailFolders('Inbox')/messages", changeType: 'created' },
    'mail.flagged':   { resource: "me/mailFolders('Inbox')/messages", changeType: 'updated' },
    'event.created':  { resource: 'me/events',                        changeType: 'created' },
    'event.updated':  { resource: 'me/events',                        changeType: 'updated' },
    'event.changed':  { resource: 'me/events',                        changeType: 'updated' },
    'file.changed':   { resource: 'me/drive/root',                    changeType: 'updated', drive: true },
    'file.new':       { resource: 'me/drive/root',                    changeType: 'updated', drive: true },
};

// How long a subscription is asked to live, and how long before its expiry the
// renewal pass renews it. Graph's maximum is 10,080 minutes for Outlook
// messages and events and 42,300 minutes for a OneDrive driveItem (subscription
// resource type, "Subscription lifetime"); anything under 45 minutes becomes 45.
// Mail and calendar keep 50 minutes, renewed in the last 5. A drive
// subscription lives a day, renewed in its last 2 hours: far under the
// maximum, so an orphan left by a failed revoke lapses within a day.
const MSGRAPH_LIFETIME_MS = 50 * 60_000;
const MSGRAPH_RENEW_LEAD_MS = 5 * 60_000;
const DRIVE_LIFETIME_MS = 24 * 60 * 60_000;
const DRIVE_RENEW_LEAD_MS = 2 * 60 * 60_000;

/** @param {string | undefined} eventType */
function lifetimeFor(eventType) {
    return MSGRAPH_RESOURCE_MAP[String(eventType)]?.drive ? DRIVE_LIFETIME_MS : MSGRAPH_LIFETIME_MS;
}
/** @param {string | undefined} eventType */
function renewLeadFor(eventType) {
    return MSGRAPH_RESOURCE_MAP[String(eventType)]?.drive ? DRIVE_RENEW_LEAD_MS : MSGRAPH_RENEW_LEAD_MS;
}

/**
 * Graph's error code from a refused request ("ExtensionError", "AccessDenied",
 * ...), or null. Only the code: the message can name the account.
 * @param {string} text
 * @returns {string | null}
 */
function graphErrorCode(text) {
    try {
        const code = JSON.parse(text)?.error?.code;
        return typeof code === 'string' ? code.slice(0, 80) : null;
    } catch {
        return null;
    }
}

// Promoted to automation/publicUrl.js so the webhook routes can share it
// (BFSF-320). Re-exported here under the original name — every existing caller
// in this file is untouched.
const { getPublicBaseUrl } = require('../publicUrl');

/**
 * The Microsoft bearer token of a trigger session. loadSession's primary is
 * whichever provider came first (Gmail before Outlook), so a user with Google
 * AND Microsoft had their Google token sent to Graph, and every subscribe and
 * renew failed with 401. The Microsoft credential sits under
 * automationProviders.microsoft then.
 * @param {{ oauthProvider?: string | null, accessToken?: string | null,
 *   automationProviders?: { microsoft?: { accessToken?: string | null } | null } | null } | null | undefined} session
 * @returns {string | null}
 */
function microsoftTokenOf(session) {
    if (session?.oauthProvider === 'microsoft' && session?.accessToken) return session.accessToken;
    if (session?.automationProviders?.microsoft?.accessToken) return session.automationProviders.microsoft.accessToken;
    // A session that names no provider at all is taken as it is (older callers and tests).
    if (!session?.oauthProvider && session?.accessToken) return session.accessToken;
    return null;
}

/**
 * Is this row a shared mailbox's? Those are never subscribed at Graph (it
 * refuses change notifications on shared mailboxes for delegated access);
 * they are polled (pollers/msGraphMail.mts).
 * @param {{ eventType?: string, filter?: Record<string, unknown> | null }} sub
 */
function isSharedMailboxSub(sub) {
    const mailbox = sub?.filter?.mailbox;
    if (mailbox === undefined || mailbox === null || !String(sub?.eventType || '').startsWith('mail.')) return false;
    const { parseMailbox } = require('../../core/integrations/outlookMailbox.mts');
    try { return parseMailbox(mailbox).shared; } catch { return true; }
}

function buildClientState(userId, automationId) {
    const secret = process.env.MSGRAPH_CLIENT_STATE_SECRET || process.env.SESSION_SECRET;
    if (!secret || secret.length < 32) {
        throw new Error('MSGRAPH_CLIENT_STATE_SECRET or SESSION_SECRET must be set (≥32 chars) for OAuth-state CSRF protection.');
    }
    return require('crypto')
        .createHmac('sha256', secret)
        .update(`${userId}|${automationId}`)
        .digest('hex');
}

/**
 * Provision an MS Graph subscription for a webhook-mode subscription row.
 * Returns `{ externalRef, expiresAt, clientState }` on success, or null on
 * failure (caller should log and proceed without webhook delivery).
 *
 * Skipped (returns null) when no PUBLIC_BASE_URL is configured — without a
 * publicly-reachable HTTPS endpoint MS Graph cannot validate the
 * notificationUrl and the POST would fail with 400.
 */
async function provisionSubscription(sub, session) {
    if (sub.provider !== 'msgraph') return null;
    const baseUrl = getPublicBaseUrl();
    if (!baseUrl) {
        log.warn(`[TriggerBus] MS Graph subscription skipped for ${sub.id} — PUBLIC_BASE_URL not set`);
        return null;
    }
    if (isSharedMailboxSub(sub)) {
        log.warn(`[TriggerBus] MS Graph subscription skipped for ${sub.id} — a shared mailbox is polled, not subscribed`);
        return null;
    }
    const token = microsoftTokenOf(session);
    if (!token) {
        log.warn(`[TriggerBus] MS Graph subscription skipped for ${sub.id} — no access token`);
        return null;
    }
    const map = MSGRAPH_RESOURCE_MAP[sub.eventType];
    if (!map) {
        log.warn(`[TriggerBus] MS Graph subscription skipped for ${sub.id} — unsupported eventType ${sub.eventType}`);
        return null;
    }
    const expiresAt = new Date(Date.now() + lifetimeFor(sub.eventType)).toISOString();
    const clientState = buildClientState(sub.userId, sub.automationId ?? sub.coworkScheduleId);
    const body = {
        changeType: map.changeType,
        notificationUrl: `${baseUrl.replace(/\/+$/, '')}/api/automation/events/msgraph`,
        resource: map.resource,
        expirationDateTime: expiresAt,
        clientState,
    };
    try {
        const r = await fetchFixedEndpoint('https://graph.microsoft.com/v1.0/subscriptions', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!r.ok) {
            // One line per refused subscription, at activation only: nothing retries it
            // (a row without expiresAt is never renewed). A drive trigger keeps working
            // on the polling tick (pollers/msGraphDrive.mts). A work account needs
            // Files.Read.All for a drive subscription, which the sign-in does not ask.
            const code = graphErrorCode(await r.text().catch(() => ''));
            const fallbackNote = map.drive ? '; the trigger is polled instead' : '';
            log.warn(`[TriggerBus] MS Graph subscription not created for ${sub.id} (${sub.eventType}): HTTP ${r.status}${code ? ` ${code}` : ''}${fallbackNote}`);
            return null;
        }
        const data = /** @type {{ id?: string, expirationDateTime?: string }} */ (await r.json().catch(() => ({})));
        if (!data?.id) {
            log.warn(`[TriggerBus] MS Graph subscribe returned no id for ${sub.id}`);
            return null;
        }
        return { externalRef: data.id, expiresAt: data.expirationDateTime || expiresAt, clientState };
    } catch (e) {
        log.warn(`[TriggerBus] MS Graph subscribe threw for ${sub.id}: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

/**
 * Best-effort revoke. We don't surface failures to the caller because
 * deactivation must succeed even if MS Graph rejects the DELETE — the next
 * renewal tick will simply not refresh the subscription, and it expires
 * on its own within its lifetime (50 minutes, a day for a drive).
 */
async function revokeSubscription(sub, session) {
    if (sub.provider !== 'msgraph') return false;
    if (!sub.externalRef) return false;
    const token = microsoftTokenOf(session);
    if (!token) return false;
    try {
        const r = await fetchFixedEndpoint(`https://graph.microsoft.com/v1.0/subscriptions/${sub.externalRef}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` },
        });
        // 404 = already gone, treat as success.
        return r.ok || r.status === 404;
    } catch (e) {
        log.warn(`[TriggerBus] MS Graph unsubscribe threw for ${sub.id}: ${/** @type {Error} */ (e).message}`);
        return false;
    }
}

// ── Subscription renewal (MS Graph) ─────────────────────

async function renewExpiringSubscriptions(ctx) {
    try {
        const subs = await ctx.store().getExpiringSubscriptions({ withinMs: Math.max(MSGRAPH_RENEW_LEAD_MS, DRIVE_RENEW_LEAD_MS) });
        const now = Date.now();
        for (const sub of subs) {
            if (sub.provider !== 'msgraph') continue;
            // Each resource is renewed in its own lead time before expiry.
            const expires = sub.expiresAt ? Date.parse(sub.expiresAt) : NaN;
            if (Number.isFinite(expires) && expires - now > renewLeadFor(sub.eventType)) continue;
            // Never renewed at Graph: a shared mailbox has no Graph subscription.
            if (isSharedMailboxSub(sub)) continue;
            try {
                const session = await ctx.loadSession(sub.userId);
                if (!sub.coworkScheduleId && !await ctx.mayReadSource(sub, session)) {
                    await ctx.escalate(sub, RENEW_FAILURE_THRESHOLD, 'integration no longer available');
                    continue;
                }
                const token = microsoftTokenOf(session);
                if (!token) {
                    await ctx.escalate(sub, RENEW_FAILURE_THRESHOLD, 'no access token');
                    continue;
                }
                const newExpiry = new Date(Date.now() + lifetimeFor(sub.eventType)).toISOString();
                const r = await fetchFixedEndpoint(`https://graph.microsoft.com/v1.0/subscriptions/${sub.externalRef}`, {
                    method: 'PATCH',
                    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ expirationDateTime: newExpiry }),
                });
                if (!r.ok) {
                    const text = await r.text().catch(() => '');
                    log.warn(`[TriggerBus] msgraph sub renewal failed: ${r.status} ${text.slice(0, 200)}`);
                    await ctx.escalate(sub, RENEW_FAILURE_THRESHOLD, `${r.status}`);
                    continue;
                }
                await ctx.store().updateSubscription(sub.id, { expiresAt: newExpiry });
                await ctx.store().resetSubscriptionFailures(sub.id);
            } catch (e) {
                log.warn(`[TriggerBus] msgraph sub renewal failed: ${/** @type {Error} */ (e).message}`);
                await ctx.escalate(sub, RENEW_FAILURE_THRESHOLD, /** @type {Error} */ (e).message);
            }
        }
    } catch (e) {
        log.warn('[TriggerBus] renewal pass error:', /** @type {Error} */ (e).message);
    }
}

module.exports = {
    MSGRAPH_RESOURCE_MAP,
    MSGRAPH_LIFETIME_MS,
    DRIVE_LIFETIME_MS,
    lifetimeFor,
    renewLeadFor,
    getPublicBaseUrl,
    buildClientState,
    microsoftTokenOf,
    isSharedMailboxSub,
    provisionSubscription,
    revokeSubscription,
    renewExpiringSubscriptions,
};
