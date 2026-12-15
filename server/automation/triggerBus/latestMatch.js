/** @typedef {import('../../core/automationModel/dslFilters').DslFilter} DslFilter */
// @typecheck
/**
 * Latest-match lookups that seed manual runs, activation and trigger
 * simulation with a real payload. Extracted verbatim from ../triggerBus.js.
 *
 * `ctx` is the object triggerBus.js builds: `store()` returns the current
 * automationStore (swappable through triggerBus._setDepsForTests), the other
 * getters return the client / integration modules, required lazily as they
 * were inline. Everything that sits in the server's import cycle comes in
 * through it, so this module stays a leaf.
 */

const { applyDslFilter } = require('../triggers/dslFilters');
const { matchGmailMailFilter, pickMatcher } = require('./filters');
const { fetchGmailMessageMetadata } = require('./pollers/gmail');
const { _ncFetchActivityRows, _ncNormaliseActivity } = require('./pollers/nextcloud');
const log = require('../../telemetry/log');
const { fallback } = require('../../utils/bestEffort');
const { HttpError } = require('../../core/http/errors');
const { confirmReceivedShares } = require('./pollers/nextcloudActivityKind.mts');

// Only activity-feed events have a sample here. In particular a Mail, Talk,
// Calendar or Forms test must not borrow an unrelated file from the feed.
const activityKinds = new Map([
    ['file.new', '_isFileCreated'], ['file.changed', '_isFileChanged'],
    ['share.received', '_isShareReceived'], ['activity.new', null],
]);

async function checkAccess(ctx, sub, session) {
    let allowed;
    try {
        allowed = await ctx.mayReadSource(sub, session);
    } catch {
        throw new HttpError(503, 'automation_access_unavailable', 'Could not verify access to the event source. Please try again.');
    }
    if (!allowed) throw new HttpError(403, 'automation_event_unavailable', 'This event source is no longer available. Check your app access.');
}

/**
 * Find the most recent Gmail message that matches a mail.new filter and
 * return it shaped like a regular trigger payload. Used by:
 *   - manual run of a Gmail-triggered automation, so the user gets a
 *     real test against actual inbox content instead of a null payload.
 *   - activate, so flipping the toggle immediately processes the latest
 *     matching email rather than only firing on subsequent arrivals.
 *
 * Returns null if no message matches (or if the user has no Gmail tokens).
 * The caller decides what to do with that — typically: skip dispatch and
 * let the run record an explanatory error.
 *
 * Filter is applied client-side via matchGmailMailFilter so the semantics
 * are identical to the polling path (case-insensitive, system-label aware,
 * fail-closed regex). Server-side `q` is used only as a coarse pre-filter
 * to keep the API call cheap.
 */
async function fetchLatestGmailMatch(ctx, userId, filter) {
    const session = await ctx.loadSession(userId);
    if (!session?.accessToken) return null;
    await checkAccess(ctx, { userId, provider: 'gmail', eventType: 'mail.new' }, session);
    try {
        const { createGoogleApiClient } = ctx.googleClient();
        const gmail = await createGoogleApiClient(session, { api: 'gmail', version: 'v1' });

        // Coarse server-side narrowing. Only fields Gmail's `q` understands
        // get pre-filtered; the rest (regex, exclude labels, freshness, ...)
        // are caught by the client-side matcher.
        /** @type {string[]} */
        const q = [];
        if (filter?.from) q.push(`from:${filter.from}`);
        if (filter?.to) q.push(`to:${filter.to}`);
        if (filter?.subjectContains) q.push(`subject:${JSON.stringify(filter.subjectContains)}`);
        if (filter?.hasAttachment === true) q.push('has:attachment');
        if (filter?.excludeFromSelf === true) q.push('-in:sent');
        // We sort by recency by default; cap to 10 candidates so a popular
        // sender can't make us page through hundreds of messages just to
        // find one that passes the regex/freshness filter.
        const list = await gmail.users.messages.list({
            userId: 'me',
            q: q.join(' ') || undefined,
            maxResults: 10,
        });
        const ids = (list.data.messages || []).map(m => m.id).filter(Boolean);
        if (ids.length === 0) return null;

        for (const id of ids) {
            const meta = await fetchGmailMessageMetadata(ctx, gmail, id).catch((e) => fallback('automation/triggerBus/latestMatch:fetchLatestGmailMatch', e, null));
            if (!meta) continue;
            const payload = { messageId: id, threadId: list.data.messages.find(m => m.id === id)?.threadId || null, ...meta };
            if (applyDslFilter(payload, filter || null, matchGmailMailFilter)) return payload;
        }
        return null;
    } catch (e) {
        log.warn(`[TriggerBus] fetchLatestGmailMatch failed for user ${userId}: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

/**
 * Find the most recent Nextcloud activity that matches an automation's trigger,
 * shaped as the trigger payload. Used to seed MANUAL runs and trigger
 * simulation for NC-triggered automations — without this an NC automation run
 * by hand gets `triggerPayload=null`, so `trigger.output.path` is undefined and
 * the first NC action fails with "path is required" (the "Sort Invoices" bug).
 * Mirrors fetchLatestGmailMatch. Returns null when nothing matches.
 * @param {DslFilter | null} filter
 * @param {string} event
 */
async function fetchLatestNextcloudMatch(ctx, userId, event, filter) {
    if (!activityKinds.has(event)) return null;
    const session = await ctx.loadSession(userId);
    if (!session) return null;
    await checkAccess(ctx, { userId, provider: 'nextcloud', eventType: event }, session);
    try {
        const rows = await _ncFetchActivityRows(ctx, userId, session);
        const payloads = rows.map(row => _ncNormaliseActivity(row, session));
        if (event === 'share.received') await confirmReceivedShares(ctx, userId, session, payloads);
        const flag = activityKinds.get(event);
        const matcher = pickMatcher('nextcloud', event);
        // _ncFetchActivityRows orders oldest first. Never reverse the shared
        // cache, which is also used by the subscription cursor.
        return payloads.reverse().find(p => (!flag || p[flag]) && applyDslFilter(p, filter || null, matcher)) || null;
    } catch (e) {
        log.warn(`[TriggerBus] fetchLatestNextcloudMatch failed for user ${userId}: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

module.exports = { fetchLatestGmailMatch, fetchLatestNextcloudMatch, supportsActivitySample: event => activityKinds.has(event) };
