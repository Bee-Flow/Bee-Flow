// @typecheck
/**
 * Nextcloud pollers, extracted verbatim from ../../triggerBus.js: the
 * activity-feed channels (file.new / file.changed / share.received /
 * activity.new) on one short-lived per-user feed cache, plus
 * notification.new, calendar.event.upcoming and mail.new (nextcloudMail.mts).
 *
 * `ctx` is the object triggerBus.js builds: `store()` returns the current
 * automationStore (swappable through triggerBus._setDepsForTests), the other
 * getters return the client / integration modules, required lazily as they
 * were inline. Everything that sits in the server's import cycle comes in
 * through it, so this module stays a leaf.
 */

const { settingValue } = require('../../../config/serverSettings/current.mts');
const log = require('../../../telemetry/log');
const { UpcomingWindow } = require('./upcoming.mts');
const { fallback } = require('../../../utils/bestEffort');
const { nextcloudFeedId } = require('../../../core/integrations/nextcloudFeedId.mts');
const { normaliseFilePayload, normaliseCalendarPayload } = require('../ncPayload.mts');
const { classifyActivity, confirmReceivedShares, warnActivityRead } = require('./nextcloudActivityKind.mts');

/**
 * Longest lead time calendar.event.upcoming honours, in minutes. Configurable
 * (0 = no cap); the default is a day. A value out of range is clamped here
 * and the builder says so when the trigger is saved (builderTools/triggerAdvice.js).
 */
function upcomingMaxLeadMinutes() {
    const raw = parseInt(String(settingValue('AUTOMATION_NC_UPCOMING_MAX_LEAD_MINUTES') ?? ''), 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 1440;
}

/** @param {unknown} value  the filter's leadMinutes */
function upcomingLeadMinutes(value) {
    const n = Number(value);
    const lead = Number.isFinite(n) && n > 0 ? n : 15;
    const max = upcomingMaxLeadMinutes();
    return Math.max(1, max > 0 ? Math.min(lead, max) : lead);
}

/** Most calendars one upcoming subscription reads per tick (0 = all). */
function upcomingMaxCalendars() {
    const raw = parseInt(String(settingValue('AUTOMATION_NC_UPCOMING_MAX_CALENDARS') ?? ''), 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 50;
}

/**
 * The calendar URIs an upcoming subscription watches: the filter's choice, or
 * every calendar the user has (falling back to 'personal' when the list
 * cannot be read).
 * @param {Record<string, any>} filter
 * @param {(args: Record<string, unknown>) => Promise<any>} listCalendars
 * @returns {Promise<string[]>}
 */
async function upcomingCalendars(filter, listCalendars) {
    const named = Array.isArray(filter.calendars)
        ? filter.calendars.map((c) => String(c ?? '').trim()).filter(Boolean)
        : [];
    const one = filter.calendar || filter.calendarUri || filter.calendarId;
    if (named.length) return [...new Set(named)];
    if (one) return [String(one)];
    const result = await listCalendars({}).catch((e) => fallback('automation/triggerBus/pollers/nextcloud:upcomingCalendars', e, null));
    const slugs = Array.isArray(result?.calendars)
        ? result.calendars.map((c) => c && c.slug).filter((s) => typeof s === 'string' && s)
        : [];
    if (!slugs.length) return ['personal'];
    return [...new Set(slugs)];
}

// File, share and activity subscriptions on the same account can share one
// feed read. Expire the data itself, even when the account never polls again.
const _ncActivityCache = new Map();
const NC_ACTIVITY_CACHE_TTL_MS = 5_000;

// Activity IDs are offsets, not times. An invalid page must leave the
// position alone or the next poll might skip a row with a broken id.
function numericId(value, minimum) {
    const n = nextcloudFeedId(value, minimum);
    if (n == null) throw new Error('Invalid Nextcloud feed position');
    return n;
}

function cursorPosition(sub) {
    return sub.lastCursor == null || sub.lastCursor === '' ? null : numericId(sub.lastCursor, 0);
}

function orderedRows(rows) {
    const unique = new Map();
    for (const row of rows) unique.set(numericId(row?.id, 1), row);
    return [...unique.values()].sort((a, b) => a.id - b.id);
}

async function fetchActivityPage(read) {
    const result = await read();
    if (result?.error || !Array.isArray(result?.activities)) throw new Error('Activity feed unavailable');
    const unique = new Map();
    for (const row of result.activities) {
        const id = numericId(row?.id, 1);
        unique.set(`${id}:${row.objectId ?? ''}`, row);
    }
    const activities = [...unique.values()].sort((a, b) => a.id - b.id);
    // Keep the observed position separate from the visible rows. A whole
    // page outside the Files selection must not block later authorised files.
    return { activities, position: activities.at(-1)?.id ?? 0 };
}

async function readActivityPage(args, userId, session, read) {
    const cached = _ncActivityCache.get(userId);
    const binding = JSON.stringify([args.since, args.limit, session?.connectorOrgId, session?.connectorNcUid, session?.nextcloudUid,
        session?.organizationId, session?.user?.organizationId, session?.oauthProvider, session?.automationProviders?.nextcloud?.nextcloudUid]);
    if (cached?.binding === binding && cached.expires > Date.now()) return cached.read;
    const current = { binding, read: fetchActivityPage(read), expires: Infinity };
    _ncActivityCache.set(userId, current);
    function forget() {
        if (_ncActivityCache.get(userId) === current) _ncActivityCache.delete(userId);
    }
    try {
        const page = await current.read;
        current.expires = Date.now() + NC_ACTIVITY_CACHE_TTL_MS;
        setTimeout(forget, NC_ACTIVITY_CACHE_TTL_MS).unref();
        return page;
    } catch (error) {
        forget();
        throw error;
    }
}

// Descending groups identify the OLDEST member. At activation, ask for
// exactly one row to get the actual newest id. A preview needs a full page.
// Subsequent polls go forward even after a confirmed empty inbox (id 0).
async function activityWindow(ctx, userId, session, since, limit) {
    const args = { filter: 'all', limit, ...(since == null ? {} : { since, sort: 'asc' }) };
    try {
        const { guardedNcCall } = ctx.ncScopeGuard();
        const result = await guardedNcCall('nextcloud_activity_list', args, { userId, session },
            () => readActivityPage(args, userId, session, () =>
                ctx.nextcloudActivityTools().executeNextcloudActivityTool('nextcloud_activity_list', args, userId, session, { expandFiles: true })));
        if (result?.error || !Array.isArray(result?.activities)) throw new Error('Activity feed unavailable');
        return result;
    } catch {
        warnActivityRead(userId, 'activity fetch');
        throw new Error('Activity feed unavailable');
    }
}

/** @param {number | null} [since] */
async function _ncFetchActivityRows(ctx, userId, session, since = null) {
    return (await activityWindow(ctx, userId, session, since, 200)).activities;
}

/**
 * Map a raw activity row to the normalised payload our triggers emit, plus
 * `_kind` flags the per-trigger filter uses to route.
 * @param {import('./nextcloudActivityKind.mts').NcActivityRow} row
 * @param {import('./nextcloudActivityKind.mts').NcPollSession} session
 * @returns {Record<string, any>}  the canonical file payload plus the activity-only keys
 */
function _ncNormaliseActivity(row, session) {
    const { sessionUid, isOwnAction, isFileCreated, isFileChanged, isShareReceived } = classifyActivity(row, session);

    // The canonical file payload (../ncPayload.mts) — the same keys the
    // connector's webhook delivers for the same event — plus the activity-only
    // keys automations may already bind to (type, subject, message, raw, ...).
    return {
        ...normaliseFilePayload({
            activityId: row.id,
            type: row.type,
            subject: row.subject,
            message: row.message,
            actor: row.actor,
            objectName: row.objectName,
            objectType: row.objectType,
            // The activity row's object id is the file id the webhook calls `id`.
            id: row.objectId ?? null,
            path: row.objectName || '',
            link: row.link,
            datetime: row.datetime,
            isOwnAction,
        }, { viewerUid: sessionUid }),
        raw: row,
        _isFileCreated: isFileCreated,
        _isFileChanged: isFileChanged,
        _isShareReceived: isShareReceived,
    };
}

/** Generic Nextcloud poller body — every Nextcloud channel uses this
 *  with a different `predicate` to pick which rows to emit. `resolve` may
 *  settle flags on the new rows before the predicate reads them. */
async function _ncPollChannel(ctx, { sub, session, predicate, resolve = null }) {
    const cursorId = cursorPosition(sub);
    const { activities: rows, position } = await activityWindow(ctx, sub.userId, session, cursorId, cursorId == null ? 1 : 200);
    if (cursorId == null) {
        await ctx.store().updateSubscription(sub.id, { lastCursor: String(position) });
        return [];
    }
    const fresh = rows.filter(r => Number(r.id) > cursorId);
    const payloads = fresh.map((row) => _ncNormaliseActivity(row, session));
    if (resolve) await resolve(payloads);
    const events = payloads.filter((p) => predicate(p));
    if (position > cursorId) {
        await ctx.store().updateSubscription(sub.id, { lastCursor: String(position) });
    }
    return events;
}

/** @param {any} ctx */
function createNextcloudPollers(ctx) {
    return {
        'file.new':       (sub, session) => _ncPollChannel(ctx, { sub, session, predicate: r => r._isFileCreated }),
        'file.changed':   (sub, session) => _ncPollChannel(ctx, { sub, session, predicate: r => r._isFileChanged }),
        'share.received': (sub, session) => _ncPollChannel(ctx, {
            sub, session, predicate: r => r._isShareReceived,
            resolve: (payloads) => confirmReceivedShares(ctx, sub.userId, session, payloads),
        }),
        'activity.new':   (sub, session) => _ncPollChannel(ctx, { sub, session, predicate: () => true }),
        // Nextcloud Mail: its own API, not the activity feed (nextcloudMail.mts).
        'mail.new': (sub, session) => require('./nextcloudMail.mts').pollNextcloudMail(ctx, sub, session),

        /**
         * notification.new — separate Notifications API, not the activity
         * feed. Cursor = highest seen notification id.
         */
        'notification.new': async (sub, session) => {
            const tools = ctx.nextcloudNotificationsTools();
            const { guardedNcCall } = ctx.ncScopeGuard();
            const cursorId = cursorPosition(sub);
            const args = { limit: 100, ...(cursorId == null ? {} : { afterId: cursorId }) };
            const result = await guardedNcCall('nextcloud_notifications_list', args, { userId: sub.userId, session },
                () => tools.executeNextcloudNotificationsTool('nextcloud_notifications_list', args, sub.userId, session));
            if (result?.error || !Array.isArray(result?.notifications)) throw new Error('Notifications unavailable');
            const items = orderedRows(result.notifications);
            if (cursorId == null) {
                const maxId = items.length ? items[items.length - 1].id : 0;
                if (maxId == null) throw new Error('Missing notification id');
                await ctx.store().updateSubscription(sub.id, { lastCursor: String(maxId) });
                return [];
            }

            const fresh = items.filter(n => Number(n.id || 0) > cursorId);
            // A confirmed range can contain only dismissed items or IDs
            // belonging to other accounts. Keep that progress on empty pages.
            let highest = result.scannedThrough == null ? cursorId : numericId(result.scannedThrough, cursorId);
            const events = [];
            for (const n of fresh) {
                if (Number(n.id || 0) > highest) highest = Number(n.id);
                events.push({
                    notificationId: n.id,
                    app: n.app || null,
                    subject: n.subject || '',
                    message: n.message || '',
                    link: n.link || null,
                    datetime: n.datetime || null,
                });
            }
            if (highest > cursorId) await ctx.store().updateSubscription(sub.id, { lastCursor: String(highest) });
            return events;
        },

        /**
         * calendar.event.upcoming — fire N minutes before a Nextcloud calendar
         * event starts. NC has no real-time push class for "starting soon", so
         * this is poll-derived (mirrors the google-calendar event.upcoming
         * handler above). The rolling window is keyed by
         * `uid|dtstart` so recurring-event instances dedupe independently.
         * Emits the shape matchNextcloudCalendarUpcomingFilter expects
         * (startsAt / summary / calendarId / calendarUri / attendees).
         *
         * Which calendars: the ones the filter names (`calendars: [...]`, or
         * one `calendar` / `calendarId` / `calendarUri`), otherwise EVERY
         * calendar the user can see — reading one calendar by default would
         * silently miss every event in the others.
         */
        'calendar.event.upcoming': async (sub, session) => {
            const tools = ctx.nextcloudCalendarTools();
            const filter = sub.filter || {};
            const leadMinutes = upcomingLeadMinutes(filter.leadMinutes);
            const includeAllDay = filter.includeAllDay === true;
            const { guardedNcCall } = ctx.ncScopeGuard();
            const all = await upcomingCalendars(filter, (args) => guardedNcCall('nextcloud_calendar_list', args, { userId: sub.userId, session },
                () => tools.executeNextcloudCalendarTool('nextcloud_calendar_list', args, sub.userId, session)));

            const window = new UpcomingWindow(sub.lastCursor, leadMinutes);
            const calendars = window.calendars(all, upcomingMaxCalendars());
            const events = [];
            let failures = 0;
            for (const calendar of calendars) {
                const evArgs = { calendar, start: window.start, end: window.end };
                const result = await guardedNcCall('nextcloud_calendar_list_events', evArgs, { userId: sub.userId, session },
                    () => tools.executeNextcloudCalendarTool('nextcloud_calendar_list_events', evArgs, sub.userId, session, { upcoming: true }));
                if (result?.error || !Array.isArray(result?.events)) {
                    failures += 1;
                    log.warn(`[TriggerBus] nextcloud calendar upcoming fetch failed for sub ${sub.id}`);
                    continue;
                }
                const items = result.events;
                if (items.length > 500) items.sort((a, b) => Date.parse(a.dtstart) - Date.parse(b.dtstart));
                for (const ev of items) {
                    if (!includeAllDay && ev.allDay) continue;
                    const startsAt = ev.dtstart;
                    const id = ev.uid || ev.href;
                    if (!id) continue;
                    // A shared appointment in two calendars still fires only once.
                    const minutesUntilStart = window.claim(`${id}|${startsAt}`, startsAt, ev.status);
                    if (minutesUntilStart === null) continue;
                    events.push(normaliseCalendarPayload({
                        uid: ev.uid || null,
                        summary: ev.summary || '',
                        description: ev.description || null,
                        startsAt,
                        endsAt: ev.dtend || null,
                        location: ev.location || null,
                        calendar,
                        calendarId: calendar,
                        calendarUri: calendar,
                        // attendees come back as {cn,email} objects; flatten to
                        // strings so matchNextcloudCalendarFilter's attendeeContains works.
                        attendees: (ev.attendees || []).map(a => (a && (a.email || a.cn)) || a).filter(Boolean),
                        organizer: ev.organizer || null,
                        allDay: !!ev.allDay,
                        minutesUntilStart,
                    }));
                    if (window.full) break;
                }
                if (window.full) break;
            }
            // Leave the position alone on a complete outage. With a rotating
            // subset, don't let an inaccessible group hide every later calendar.
            if (calendars.length === all.length && failures === calendars.length) throw new Error('Calendars unavailable');
            const lastCursor = window.cursor();
            if (lastCursor !== sub.lastCursor) await ctx.store().updateSubscription(sub.id, { lastCursor });
            return events;
        },
    };
}

/** Test seam: forget the cached feed of one user (the warning clock stays). @param {string} userId */
function _ncActivityCacheReset(userId) {
    _ncActivityCache.delete(userId);
}

module.exports = { createNextcloudPollers, _ncFetchActivityRows, _ncNormaliseActivity, _ncActivityCacheReset, upcomingLeadMinutes, upcomingMaxLeadMinutes, upcomingCalendars };
