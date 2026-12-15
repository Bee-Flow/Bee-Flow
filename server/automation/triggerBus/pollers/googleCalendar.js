// @typecheck
/**
 * Google Calendar pollers (event.changed via syncToken, event.upcoming),
 * extracted verbatim from ../../triggerBus.js.
 *
 * `ctx` is the object triggerBus.js builds: `store()` returns the current
 * automationStore (swappable through triggerBus._setDepsForTests), the other
 * getters return the client / integration modules, required lazily as they
 * were inline. Everything that sits in the server's import cycle comes in
 * through it, so this module stays a leaf.
 */

const log = require('../../../telemetry/log');
const { UpcomingWindow } = require('./upcoming.mts');

// A short page can still have a continuation. Finish the chain before
// staging any cursor, and never follow a broken provider loop forever.
async function* calendarPages(cal, params) {
    const tokens = new Set();
    let pageToken;
    for (let index = 0; index < 32; index++) {
        const { data } = await cal.events.list({ ...params, pageToken });
        if (!data || (data.items != null && !Array.isArray(data.items))) throw new Error('Invalid Calendar page');
        yield data;
        pageToken = data.nextPageToken;
        if (pageToken == null || pageToken === '') return;
        if (typeof pageToken !== 'string' || tokens.has(pageToken)) throw new Error('Invalid Calendar continuation');
        tokens.add(pageToken);
    }
    throw new Error('Calendar pagination limit reached');
}

function eventPayload(ev, calendarId) {
    return {
        eventId: ev.id,
        summary: ev.summary || '',
        description: ev.description || null,
        start: ev.start || null,
        end: ev.end || null,
        status: ev.status || null,
        calendarId,
        organizer: ev.organizer || null,
        attendees: ev.attendees || [],
        htmlLink: ev.htmlLink || null,
    };
}

/** @param {Pick<import('./gmail').PollerCtx, 'store' | 'googleClient'>} ctx */
function createGoogleCalendarPollers(ctx) {
    return {
        'event.changed': async (sub, session) => {
            const { createGoogleApiClient } = ctx.googleClient();
            const cal = await createGoogleApiClient(session, { api: 'calendar', version: 'v3' });
            const isBootstrap = !sub.lastCursor;
            // Calendar's syncToken expires after ~1 month of disuse and
            // returns 410 Gone — same recoverable shape as Gmail's 404.
            // Drop the cursor and let the next tick re-bootstrap.
            try {
                const calendarId = sub.filter?.calendarId || 'primary';
                let syncToken = null;
                const items = [];
                for await (const data of calendarPages(cal, {
                    calendarId, syncToken: sub.lastCursor || undefined, maxResults: 2500,
                })) {
                    if (!isBootstrap) items.push(...(data.items || []));
                    // Only the last page can anchor a complete sync.
                    syncToken = data.nextSyncToken;
                }
                if (!syncToken || typeof syncToken !== 'string') throw new Error('Missing Calendar sync token');
                await ctx.store().updateSubscription(sub.id, { lastCursor: syncToken });
                if (isBootstrap) {
                    log.info(`[TriggerBus] calendar bootstrap sub ${sub.id} anchored`);
                    return [];
                }
                return items.map(ev => eventPayload(ev, calendarId));
            } catch (err) {
                const code = err?.code || err?.response?.status;
                if (code === 410) {
                    log.warn(`[TriggerBus] calendar syncToken stale for sub ${sub.id} — clearing.`);
                    await ctx.store().updateSubscription(sub.id, { lastCursor: null });
                    // Bootstrap on the next tick — return [] so we don't
                    // dump a year of historic events into the user's lap.
                    return [];
                }
                throw err;
            }
        },

        /**
         * event.upcoming — fire N minutes before the start of an event.
         */
        'event.upcoming': async (sub, session) => {
            const { createGoogleApiClient } = ctx.googleClient();
            const cal = await createGoogleApiClient(session, { api: 'calendar', version: 'v3' });

            const filter = sub.filter || {};
            const leadMinutes = Math.max(1, Math.min(Number(filter.leadMinutes) || 15, 240));
            const calendarId = filter.calendarId || 'primary';
            const includeAllDay = filter.includeAllDay === true;

            const window = new UpcomingWindow(sub.lastCursor, leadMinutes, 5);
            const events = [];
            for await (const data of calendarPages(cal, {
                calendarId,
                timeMin: window.start, timeMax: window.end,
                singleEvents: true, orderBy: 'startTime', maxResults: 250,
            })) {
                for (const ev of (data.items || [])) {
                    if (!includeAllDay && !ev.start?.dateTime) continue;
                    const start = ev.start?.dateTime || ev.start?.date;
                    const minutesUntilStart = window.claim(ev.id, start, ev.status);
                    if (minutesUntilStart === null) continue;
                    events.push({ ...eventPayload(ev, calendarId), minutesUntilStart });
                    if (window.full) break;
                }
                // A later tick resumes from the still-live window. This
                // cursor records individual ids, not a high-water mark.
                if (window.full) break;
            }
            const lastCursor = window.cursor();
            if (lastCursor !== sub.lastCursor) await ctx.store().updateSubscription(sub.id, { lastCursor });
            return events;
        },
    };
}

module.exports = { createGoogleCalendarPollers };
