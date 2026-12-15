// @typecheck strict
/**
 * Nextcloud Calendar Tools — CalDAV CRUD over /remote.php/dav/calendars/<uid>/.
 *
 * Auth + base-URL handled by ./nextcloudClient (Bearer when the user logged in
 * via Nextcloud OAuth, app-password Basic otherwise — exact same dual-mode
 * pattern as nextcloudTools.js).
 *
 * iCal handling delegates to ical.js (RFC 5545 line folding, escaping,
 * timezone resolution); WebDAV multistatus parsing uses fast-xml-parser.
 */

const crypto = require('crypto');
const ICAL = require('ical.js');
const { XMLParser } = require('fast-xml-parser');
const ncClient = require('./nextcloudClient');
const { hasWritePrivilege } = require('./nextcloudDavProps');
const { extractReason } = require('./nextcloudHttpError');
const { CalendarInputError, buildVCalendarEvent, updateVCalendarEvent } = require('./nextcloudCalendarIcs');
const { fallback } = require('../utils/bestEffort');
const { PROPFIND_CALENDARS, calendarQueryReport } = require('./nextcloudCalDavQueries');
const { calendarsRoot, eventHref, fetchEventByUid } = require('./nextcloudCalendarLookup');

const xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: true,
    htmlEntities: true,
});

const NEXTCLOUD_CALENDAR_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'nextcloud_calendar_list',
            description: 'List the user\'s Nextcloud calendars (name, URL slug, color, read/write status).',
            parameters: { type: 'object', properties: {} }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_calendar_list_events',
            description: 'List events from a Nextcloud calendar within a date range. Returns title, start/end (ISO 8601), location, description, attendees, organiser, uid.',
            parameters: {
                type: 'object',
                properties: {
                    calendar: { type: 'string', description: 'Calendar slug (from nextcloud_calendar_list, e.g. "personal"). Defaults to "personal" if omitted.' },
                    start: { type: 'string', description: 'Range start as ISO 8601 (e.g. "2026-04-01T00:00:00Z"). Defaults to now.' },
                    end: { type: 'string', description: 'Range end as ISO 8601 (e.g. "2026-05-01T00:00:00Z"). Defaults to start + 30 days.' },
                    limit: { type: 'integer', description: 'Maximum number of events (default 100, max 500).' }
                }
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_calendar_search_events',
            description: 'Search events in a calendar by case-insensitive substring match against summary, description, location, attendee list. Optional date-range narrowing.',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Substring to match (case-insensitive).' },
                    calendar: { type: 'string', description: 'Calendar slug. Searches all calendars if omitted.' },
                    start: { type: 'string', description: 'Optional ISO 8601 range start.' },
                    end: { type: 'string', description: 'Optional ISO 8601 range end.' },
                    limit: { type: 'integer', description: 'Max events to return (default 50, max 200).' }
                },
                required: ['query']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_calendar_get_event',
            description: 'Fetch a single event by its uid from a calendar.',
            parameters: {
                type: 'object',
                properties: {
                    calendar: { type: 'string', description: 'Calendar slug.' },
                    uid: { type: 'string', description: 'Event UID (returned from list/search).' }
                },
                required: ['calendar', 'uid']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_calendar_create_event',
            description: 'Create a new calendar event. The user has approved this — go ahead and create it. Times are ISO 8601; if no timezone is given, UTC is assumed.',
            parameters: {
                type: 'object',
                properties: {
                    calendar: { type: 'string', description: 'Calendar slug to create the event in (e.g. "personal").' },
                    summary: { type: 'string', description: 'Event title.' },
                    start: { type: 'string', description: 'Start time as ISO 8601 (e.g. "2026-05-01T14:00:00Z").' },
                    end: { type: 'string', description: 'End time as ISO 8601. If omitted, defaults to start + 1 hour.' },
                    description: { type: 'string', description: 'Optional event body.' },
                    location: { type: 'string', description: 'Optional location string.' },
                    attendees: { type: 'array', items: { type: 'string' }, description: 'Optional list of attendee emails.' },
                    allDay: { type: 'boolean', description: 'Set true for an all-day event (start/end are date-only).' }
                },
                required: ['calendar', 'summary', 'start']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_calendar_update_event',
            description: 'Update fields on an existing event. Only provided fields are changed; omitted fields are preserved. The user has approved this update.',
            parameters: {
                type: 'object',
                properties: {
                    calendar: { type: 'string', description: 'Calendar slug.' },
                    uid: { type: 'string', description: 'Event UID.' },
                    summary: { type: 'string' },
                    start: { type: 'string', description: 'ISO 8601.' },
                    end: { type: 'string', description: 'ISO 8601.' },
                    description: { type: 'string' },
                    location: { type: 'string' },
                    attendees: { type: 'array', items: { type: 'string' } },
                    allDay: { type: 'boolean', description: 'Switch between all-day and timed; start is then required.' }
                },
                required: ['calendar', 'uid']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_calendar_delete_event',
            description: 'Delete a calendar event. Always confirm with the user before calling this — deletion cannot be undone via the API.',
            parameters: {
                type: 'object',
                properties: {
                    calendar: { type: 'string', description: 'Calendar slug.' },
                    uid: { type: 'string', description: 'Event UID.' }
                },
                required: ['calendar', 'uid']
            }
        }
    }
];

// ─── iCal helpers (ical.js-backed) ─────────────────────────────────

/**
 * @param {string} iso
 */
function toICalUtcStamp(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) throw new Error(`Invalid date: ${iso}`);
    return ICAL.Time.fromJSDate(d, true).toICALString();
}

/**
 * @param {ICAL.Time} time
 */
function icsTimeToISO(time) {
    if (!time) return null;
    if (time.isDate) {
        // All-day: emit YYYY-MM-DD with no time component.
        /**
         * @param {number} n
         */
        const pad = (n) => String(n).padStart(2, '0');
        return `${time.year}-${pad(time.month)}-${pad(time.day)}`;
    }
    return time.toJSDate().toISOString();
}

// A Nextcloud Talk meeting link is `…/call/<token>`. When a calendar event has
// a Talk conversation, the URL lives in DESCRIPTION and/or the custom
// X-MAILCLIENT-ONLINE-MEETING property (not LOCATION) — check all of them.
const TALK_CALL_URL_RE = /\/call\/([A-Za-z0-9]+)/;
/**
 * @param {(string | ICAL.Time | ICAL.Binary | ICAL.Duration | ICAL.Period | ICAL.Recur | ICAL.UtcOffset | import("../node_modules/ical.js/dist/types/types.js", { with: { "resolution-mode": "import" } }).Geo | null)[]} texts
 */
function talkTokenFromTexts(...texts) {
    for (const t of texts) {
        if (!t) continue;
        const m = String(t).match(TALK_CALL_URL_RE);
        if (m) return m[1];
    }
    return null;
}

/**
 * @param {ICAL.Component} vevent
 */
function eventFromIcal(vevent) {
    const ev = new ICAL.Event(vevent);
    const attendees = (ev.attendees || []).map((p) => {
        const val = p.getFirstValue() || '';
        return { cn: p.getParameter('cn') || null, email: String(val).replace(/^mailto:/i, '') };
    });
    let organizer = null;
    if (ev.organizer) {
        const orgProp = vevent.getFirstProperty('organizer');
        const val = ev.organizer || '';
        organizer = {
            cn: orgProp ? (orgProp.getParameter('cn') || null) : null,
            email: String(val).replace(/^mailto:/i, ''),
        };
    }
    let xMeeting = null;
    try { xMeeting = vevent.getFirstPropertyValue('x-mailclient-online-meeting'); } catch (err) { fallback('integrations/nextcloudCalendarTools:eventFromIcal', err); /* no x-prop */ }
    return {
        uid: ev.uid || null,
        status: vevent.getFirstPropertyValue('status') || null,
        summary: ev.summary || null,
        description: ev.description || null,
        location: ev.location || null,
        attendees,
        dtstart: icsTimeToISO(ev.startDate),
        dtend: icsTimeToISO(ev.endDate),
        // Set on one occurrence of a series (an expanded REPORT, or a moved
        // occurrence): uid + recurrenceId tells the occurrences apart.
        recurrenceId: icsTimeToISO(ev.recurrenceId),
        organizer,
        allDay: !!(ev.startDate && ev.startDate.isDate),
        // Talk room token if this event is linked to a Talk conversation.
        talkToken: talkTokenFromTexts(ev.description, ev.location, xMeeting),
    };
}

/**
 * @param {string} text
 */
function parseICal(text) {
    if (!text) return [];
    let jcal;
    try { jcal = ICAL.parse(text); } catch (_) { return []; }
    const root = new ICAL.Component(jcal);
    const vevents = root.getAllSubcomponents('vevent');
    return vevents.map(eventFromIcal);
}

// ─── DAV helpers ──────────────────────────────────────────────────

// Normalize a multistatus XML response into [{ href, props }] — only 2xx
// propstat entries are merged. Reused for both PROPFIND and REPORT replies.
/**
 * @param {string | Uint8Array<ArrayBufferLike>} xml
 * @returns {Array<{ href: string, props: import('./nextcloudFiles/webdav').DavProps }>}
 */
function parseMultistatusResponses(xml) {
    const parsed = xmlParser.parse(xml);
    const ms = parsed?.multistatus;
    if (!ms) return [];
    const list = Array.isArray(ms.response) ? ms.response : (ms.response ? [ms.response] : []);
    return list.map((/** @type {{ href?: string, propstat?: unknown }} */ r) => {
        const propstats = Array.isArray(r.propstat) ? r.propstat : (r.propstat ? [r.propstat] : []);
        /** @type {import('./nextcloudFiles/webdav').DavProps} */
        const props = {};
        for (const ps of propstats) {
            const status = ps.status || '';
            if (status && !/\b2\d\d\b/.test(status)) continue;
            Object.assign(props, ps.prop || {});
        }
        return { href: r.href || '', props };
    });
}

/** @param {import('./nextcloudFiles/webdav').DavProps} props */
function supportsVEvent(props) {
    const set = props['supported-calendar-component-set'];
    if (!set || !set.comp) return false;
    const comps = Array.isArray(set.comp) ? set.comp : [set.comp];
    return comps.some((/** @type {{ [x: string]: string; name: string; }} */ c) => c && (c['@_name'] === 'VEVENT' || c.name === 'VEVENT'));
}

/**
 * @param {string | Uint8Array<ArrayBufferLike>} xml
 * @param {string} baseUrl
 * @param {string | undefined} uid
 */
function parsePropfindCalendars(xml, baseUrl, uid) {
    const root = `/remote.php/dav/calendars/${decodeURIComponent(String(uid))}`;
    const calendars = [];
    for (const { href, props } of parseMultistatusResponses(xml)) {
        if (!href || !supportsVEvent(props)) continue;
        const decoded = decodeURIComponent(href);
        if (decoded.replace(/\/+$/, '') === root) continue;
        const slug = /** @type {string} */ (decoded.replace(/\/+$/, '').split('/').pop()); // split yields one part at least
        const displayname = props.displayname || slug;
        calendars.push({
            slug,
            displayName: displayname,
            href,
            writable: hasWritePrivilege(props),
        });
    }
    return calendars;
}

/**
 * @param {string | Uint8Array<ArrayBufferLike>} xml
 */
function parseMultiStatus(xml) {
    // Returns [{ href, etag, calendarData }] — used by REPORT calendar-query.
    return parseMultistatusResponses(xml)
        .filter(({ href, props }) => href && props['calendar-data'] !== undefined)
        .map(({ href, props }) => ({
            href: decodeURIComponent(href),
            etag: props.getetag || null,
            // fast-xml-parser already decoded entities; calendar-data is the inner ICS text.
            calendarData: props['calendar-data'] || '',
        }));
}

/**
 * @param {string} action
 * @param {string} body
 * @param {number} status
 */
function eventWriteError(action, status, body) {
    if (status >= 500) return `Event ${action} failed (${status}): the Nextcloud server reported an internal error.`;
    const reason = extractReason(body);
    return `Event ${action} failed (${status})${reason ? `: ${reason}` : ''}`;
}

/** @param {string} calendar */
function readOnlyError(calendar) {
    return `Calendar "${calendar}" is read-only or you lack permission to change it (403). Use nextcloud_calendar_list to see which calendars are writable.`;
}

// ─── Tool execution ──────────────────────────────────────────────

/**
 * @typedef {{ calendar?: string, uid?: string, summary?: string, description?: string, location?: string, start?: string, end?: string, allDay?: boolean, attendees?: string[], query?: string, limit?: number }} CalendarArgs
 * @typedef {Awaited<ReturnType<typeof ncClient.resolveAuth>> & { calRoot: string, upcoming?: boolean }} CalendarCtx
 * @typedef {(args: CalendarArgs, c: CalendarCtx) => Promise<Record<string, any>>} CalendarHandler
 */

/** @param {CalendarCtx} c @param {string} slug @param {string | null} start @param {string | null} end */
function reportEvents(c, slug, start, end) {
    return c.fetch(`${c.calRoot}/${encodeURIComponent(slug)}/`, {
        method: 'REPORT',
        headers: { 'Depth': '1', 'Content-Type': 'application/xml; charset=utf-8' },
        body: calendarQueryReport(start, end),
    });
}

/** @param {CalendarCtx} c */
function propfindCalendars(c) {
    return c.fetch(`${c.calRoot}/`, {
        method: 'PROPFIND',
        headers: { 'Depth': '1', 'Content-Type': 'application/xml; charset=utf-8' },
        body: PROPFIND_CALENDARS,
    });
}

/** @type {CalendarHandler} */
async function listCalendars(_args, c) {
    const res = await propfindCalendars(c);
    if (res.status === 401) return { error: c.authError };
    if (!res.ok) return { error: `Nextcloud calendar list failed (${res.status})` };
    const xml = await res.text();
    const calendars = parsePropfindCalendars(xml, c.baseUrl, c.uid);
    return { count: calendars.length, calendars };
}

/** @type {CalendarHandler} */
async function listEvents(args, c) {
    const calendar = args.calendar || 'personal';
    const limit = c.upcoming ? 5000 : Math.min(Math.max(args.limit || 100, 1), 500);
    const start = args.start ? toICalUtcStamp(args.start) : toICalUtcStamp(new Date().toISOString());
    const end = args.end
        ? toICalUtcStamp(args.end)
        : toICalUtcStamp(new Date(Date.now() + 30 * 86400_000).toISOString());

    const res = await reportEvents(c, calendar, start, end);
    if (res.status === 401) return { error: c.authError };
    if (res.status === 404) return { error: `Calendar not found: ${calendar}` };
    if (!res.ok) return { error: `Nextcloud calendar query failed (${res.status})` };
    return collectEvents(await res.text(), calendar, limit, c.upcoming);
}

/**
 * @param {string} xml
 * @param {string} calendar
 * @param {number} limit
 * @param {boolean} [upcoming]
 */
function collectEvents(xml, calendar, limit, upcoming) {
    const events = [];
    for (const item of parseMultiStatus(xml)) {
        const parsed = parseICal(item.calendarData);
        for (const ev of parsed) {
            if (upcoming && String(ev.status).toUpperCase() === 'CANCELLED') continue;
            if (upcoming && events.length >= limit) return { error: 'Upcoming calendar window too large' };
            events.push({ ...ev, etag: item.etag, href: item.href, calendar });
        }
        if (!upcoming && events.length >= limit) break;
    }
    return { calendar, count: events.length, events: events.slice(0, limit) };
}

/** @param {ReturnType<typeof eventFromIcal>} ev */
function eventHaystack(ev) {
    return [ev.summary, ev.description, ev.location, ...ev.attendees.map(a => `${a.cn || ''} ${a.email || ''}`)].join(' ').toLowerCase();
}

/**
 * The calendars a search covers: the one asked for, or every calendar.
 * @param {CalendarArgs} args @param {CalendarCtx} c
 * @returns {Promise<{ slugs: string[] } | { error: string }>}
 */
async function searchTargets(args, c) {
    const asked = /** @type {string[]} */ ([args.calendar].filter(Boolean));
    if (asked.length) return { slugs: asked };
    const listRes = await propfindCalendars(c);
    if (listRes.status === 401) return { error: c.authError };
    if (!listRes.ok) return { error: `Failed to enumerate calendars (${listRes.status})` };
    const listXml = await listRes.text();
    return { slugs: parsePropfindCalendars(listXml, c.baseUrl, c.uid).map(cal => cal.slug) };
}

/** @type {CalendarHandler} */
async function searchEvents(args, c) {
    const q = String(args.query || '').toLowerCase().trim();
    if (!q) return { error: 'query is required' };
    const limit = Math.min(Math.max(args.limit || 50, 1), 200);
    const targets = await searchTargets(args, c);
    if ('error' in targets) return targets;

    const start = args.start ? toICalUtcStamp(args.start) : null;
    const end = args.end ? toICalUtcStamp(args.end) : null;
    /** @type {Record<string, any>[]} */
    const matches = [];

    for (const slug of targets.slugs) {
        const res = await reportEvents(c, slug, start, end);
        if (!res.ok) continue;
        const items = parseMultiStatus(await res.text());
        outer: for (const item of items) {
            for (const ev of parseICal(item.calendarData)) {
                if (!eventHaystack(ev).includes(q)) continue;
                matches.push({ ...ev, etag: item.etag, href: item.href, calendar: slug });
                if (matches.length >= limit) break outer;
            }
        }
        if (matches.length >= limit) break;
    }
    return { query: args.query, count: matches.length, events: matches };
}

/** @type {CalendarHandler} */
async function getEvent(args, c) {
    if (!args.calendar || !args.uid) return { error: 'calendar and uid are required' };
    const { res } = await fetchEventByUid(c, args.calendar, args.uid, {});
    if (res.status === 401) return { error: c.authError };
    if (res.status === 404) return { error: `Event not found: ${args.uid}` };
    if (!res.ok) return { error: `Nextcloud event fetch failed (${res.status})` };
    const text = await res.text();
    const events = parseICal(text);
    return events[0]
        ? { ...events[0], etag: res.headers.get('etag'), calendar: args.calendar }
        : { error: 'No VEVENT found in response' };
}

/**
 * The iCalendar text `build` makes, or the input error it refused with.
 * @param {() => string} build
 * @returns {{ ical: string } | { error: string }}
 */
function icalOrInputError(build) {
    try {
        return { ical: build() };
    } catch (err) {
        if (err instanceof CalendarInputError) return { error: /** @type {Error} */ (err).message };
        throw err;
    }
}

/** @type {CalendarHandler} */
async function createEvent(args, { baseUrl, uid, fetch: ncFetch, authError }) {
    if (!args.calendar || !args.summary || !args.start) {
        return { error: 'calendar, summary, and start are required' };
    }
    const eventUid = `${crypto.randomUUID()}@${new URL(baseUrl).hostname}`;
    const built = icalOrInputError(() => buildVCalendarEvent({
        uid: eventUid,
        summary: args.summary,
        start: /** @type {string} */ (args.start), // required above
        end: args.end,
        description: args.description,
        location: args.location,
        attendees: args.attendees,
        allDay: !!args.allDay,
    }));
    if ('error' in built) return built;
    const res = await ncFetch(eventHref(baseUrl, uid, args.calendar, eventUid), {
        method: 'PUT',
        headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' },
        body: built.ical,
    });
    if (res.status === 401) return { error: authError };
    if (res.status === 404) return { error: `Calendar not found: ${args.calendar}` };
    if (res.status === 403) return { error: readOnlyError(args.calendar) };
    if (!res.ok && res.status !== 201 && res.status !== 204) {
        const body = await res.text().catch(() => '');
        return { error: eventWriteError('create', res.status, body) };
    }
    return { success: true, calendar: args.calendar, uid: eventUid, etag: res.headers.get('etag') };
}

/** @type {CalendarHandler} */
async function updateEvent(args, c) {
    if (!args.calendar || !args.uid) return { error: 'calendar and uid are required' };
    // Fetch current to merge fields.
    const { res: getRes, url: eventUrl } = await fetchEventByUid(c, args.calendar, args.uid, {});
    if (getRes.status === 401) return { error: c.authError };
    if (getRes.status === 404) return { error: `Event not found: ${args.uid}` };
    if (!getRes.ok) return { error: `Could not load event for update (${getRes.status})` };
    const currentText = await getRes.text();
    const currentEtag = getRes.headers.get('etag');
    const built = icalOrInputError(() => updateVCalendarEvent(currentText, {
        summary: args.summary,
        description: args.description,
        location: args.location,
        start: args.start,
        end: args.end,
        attendees: args.attendees,
        allDay: args.allDay,
    }));
    if ('error' in built) return built;
    const putRes = await c.fetch(eventUrl, {
        method: 'PUT',
        headers: {
            'Content-Type': 'text/calendar; charset=utf-8',
            ...(currentEtag ? { 'If-Match': currentEtag } : {}),
        },
        body: built.ical,
    });
    if (putRes.status === 401) return { error: c.authError };
    if (putRes.status === 403) return { error: readOnlyError(args.calendar) };
    if (putRes.status === 412) return { error: 'Event was modified by another client; refetch and retry.' };
    if (!putRes.ok && putRes.status !== 204) {
        const body = await putRes.text().catch(() => '');
        return { error: eventWriteError('update', putRes.status, body) };
    }
    return { success: true, calendar: args.calendar, uid: args.uid, etag: putRes.headers.get('etag') };
}

/** @type {CalendarHandler} */
async function deleteEvent(args, c) {
    if (!args.calendar || !args.uid) return { error: 'calendar and uid are required' };
    const { res } = await fetchEventByUid(c, args.calendar, args.uid, { method: 'DELETE' });
    if (res.status === 401) return { error: c.authError };
    if (res.status === 404) return { error: `Event not found: ${args.uid}` };
    if (!res.ok && res.status !== 204) return { error: `Event delete failed (${res.status})` };
    return { success: true, calendar: args.calendar, uid: args.uid };
}

/** @type {Record<string, CalendarHandler>} */
const HANDLERS = {
    nextcloud_calendar_list: listCalendars,
    nextcloud_calendar_list_events: listEvents,
    nextcloud_calendar_search_events: searchEvents,
    nextcloud_calendar_get_event: getEvent,
    nextcloud_calendar_create_event: createEvent,
    nextcloud_calendar_update_event: updateEvent,
    nextcloud_calendar_delete_event: deleteEvent,
};

/**
 * @param {string} toolName
 * @param {CalendarArgs} args
 * @param {string} userId
 * @param {Partial<Express.Session>} session
 * @param {import('./nextcloudToolFamily').NcToolExtras & { upcoming?: boolean }} [options] Internal poller read, never taken from tool arguments.
 */
async function executeNextcloudCalendarTool(toolName, args, userId, session, options = {}) {
    const ctx = await ncClient.resolveAuth(session, userId);
    const handler = Object.hasOwn(HANDLERS, toolName) ? HANDLERS[toolName] : null;
    if (!handler) return { error: `Unknown Nextcloud calendar tool: ${toolName}` };
    return handler(args, { ...ctx, upcoming: options.upcoming, calRoot: calendarsRoot(ctx.baseUrl, ctx.uid) });
}

/** @param {unknown} toolName */
function isNextcloudCalendarTool(toolName) {
    return typeof toolName === 'string' && toolName.startsWith('nextcloud_calendar_');
}

module.exports = {
    NEXTCLOUD_CALENDAR_TOOLS,
    executeNextcloudCalendarTool,
    isNextcloudCalendarTool,
};
