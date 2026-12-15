// @typecheck strict
/**
 * The CalDAV request bodies of the Nextcloud calendar tools
 * (./nextcloudCalendarTools.js): the PROPFIND that lists calendars and the
 * calendar-query REPORT that lists events.
 */

const PROPFIND_CALENDARS = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:oc="http://owncloud.org/ns">
  <d:prop>
    <d:displayname/>
    <d:resourcetype/>
    <c:supported-calendar-component-set/>
    <cs:getctag/>
    <oc:owner-principal/>
    <d:current-user-privilege-set/>
  </d:prop>
</d:propfind>`;

/**
 * A calendar-query REPORT. With a range, the server is asked to EXPAND
 * recurring events (RFC 4791 9.6.5): without it, a series matches when any of
 * its occurrences falls in the range, but comes back as the stored master
 * VEVENT, so a weekly meeting created in January was listed with its January
 * start. Expanded, every occurrence in the range is its own VEVENT (in UTC,
 * with a RECURRENCE-ID), moved occurrences included.
 * @param {string | null} rangeStart
 * @param {string | null} rangeEnd
 */
function calendarQueryReport(rangeStart, rangeEnd) {
    const hasRange = !!(rangeStart && rangeEnd);
    const range = hasRange
        ? `<c:time-range start="${rangeStart}" end="${rangeEnd}"/>`
        : '';
    const calendarData = hasRange
        ? `<c:calendar-data><c:expand start="${rangeStart}" end="${rangeEnd}"/></c:calendar-data>`
        : '<c:calendar-data/>';
    return `<?xml version="1.0" encoding="utf-8" ?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    ${calendarData}
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT">${range}</c:comp-filter>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;
}

/** @param {string} text */
function xmlText(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * A calendar-query REPORT for the object that holds one UID. The file name of
 * an event is the client's choice: an invitation Nextcloud delivers is stored
 * as `sabredav-<random>.ics` under the organiser's UID.
 * @param {string} eventUid
 */
function calendarUidReport(eventUid) {
    return `<?xml version="1.0" encoding="utf-8" ?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT">
        <c:prop-filter name="UID">
          <c:text-match collation="i;octet">${xmlText(eventUid)}</c:text-match>
        </c:prop-filter>
      </c:comp-filter>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;
}

/** @typedef {Pick<Awaited<ReturnType<typeof import('./nextcloudClient').resolveAuth>>, 'fetch'> & { calRoot: string }} CalendarCtx */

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

module.exports = { reportEvents, propfindCalendars, PROPFIND_CALENDARS, calendarQueryReport, calendarUidReport };
