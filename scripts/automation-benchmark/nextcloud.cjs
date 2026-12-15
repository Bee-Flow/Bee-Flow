'use strict';
// Exercise Bee Flow's actual Nextcloud clients, scope guard and trigger pollers.
// Only the local account directory, grant store and cursor store are fixtures.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { networkInterfaces } = require('node:os');
const { existsSync } = require('node:fs');
const fromServer = createRequire('/app/package.json');
assert.equal(__dirname, '/scenario');
assert.equal(process.cwd(), '/app');
assert.ok(!existsSync('/app/.env') && !existsSync('/.env'));
assert.ok(
    Object.values(networkInterfaces())
        .flat()
        .every((i) => i.internal),
);
const url = 'http://127.0.0.1';
const roles = ['source', 'watch', 'other'];
const session = (role) => ({ user: { id: role, organizationId: 'example' }, nextcloudUid: 'fixture' + role });
const scopes = new Map();
const cursors = new Map();
const directory = fromServer.resolve('./stores/userStore');
fromServer.cache[directory] = {
    id: directory,
    loaded: true,
    exports: {
        async getAppPassword(role) {
            assert.ok(roles.includes(role));
            const password = process.env['NC_PASS_' + role.toUpperCase()];
            assert.match(password, /^[0-9a-f]{48}$/);
            return { url, username: session(role).nextcloudUid, password };
        },
    },
};
fromServer('./core/integrations/ncScope').resolveNcScope = async ({ userId }) => scopes.get(userId) || {};
const guard = fromServer('./core/integrations/ncScopeGuard');
function select(role, family, path) {
    scopes.set(role, { [family]: path ? { mode: 'selected', selected: new Set([path]) } : { mode: 'off' } });
    guard.invalidateScopeCache(role);
}
const nc = fromServer('./integrations/nextcloudClient');
const { createNextcloudPollers } = fromServer('./automation/triggerBus/pollers/nextcloud');
const { fetchLatestNextcloudMatch } = fromServer('./automation/triggerBus/latestMatch.js');
const { acceptsDelivery } = fromServer('./automation/triggerBus/sourceAccess.mts');
const ctx = {
    ncScopeGuard: () => guard,
    nextcloudActivityTools: () => fromServer('./integrations/nextcloudActivityTools'),
    nextcloudNotificationsTools: () => fromServer('./integrations/nextcloudNotificationsTools'),
    nextcloudCalendarTools: () => fromServer('./integrations/nextcloudCalendarTools'),
    store: () => ({ updateSubscription: async (id, patch) => cursors.set(id, patch.lastCursor) }),
};
const pollers = createNextcloudPollers(ctx);
function poll(userId, event, filter = {}) {
    const id = userId + ':' + event;
    return pollers[event]({ id, userId, filter, lastCursor: cursors.get(id) ?? null }, session(userId));
}
function accepts(userId, event, payload) {
    const appEvent = { provider: 'nextcloud', event };
    return acceptsDelivery(
        {
            userId,
            organizationId: 'example',
            session: session(userId),
            payload: { ...payload, ...appEvent },
            trigger: { kind: 'app_event', appEvent },
        },
        async () => true,
    );
}
async function call(role, path, method, body, headers = {}) {
    const auth = await nc.resolveAuth(session(role), role);
    assert.equal(auth.uid, session(role).nextcloudUid);
    const response = await auth.fetch(url + path, {
        method,
        body,
        headers: { Accept: 'application/json', 'OCS-APIRequest': 'true', ...headers },
    });
    if (!response.ok) throw Error('Nextcloud ' + method + ' ' + response.status + ' at ' + path);
    if (response.headers.get('content-type')?.includes('application/json')) {
        const data = await response.json();
        if (data?.ocs?.meta?.status === 'failure') throw Error('Nextcloud OCS failure ' + data.ocs.meta.statuscode);
    } else await response.text();
}
async function notifications() {
    for (const role of ['watch', 'other']) cursors.set(role + ':notification.new', '0');
    const received = async (role) =>
        (await poll(role, 'notification.new')).filter((r) => r.subject?.startsWith('Synthetic status '));
    const rows = [];
    for (let tick = 0; tick < 3 && rows.length < 51; tick++) rows.push(...await received('watch'));
    assert.deepEqual(
        rows.map((r) => r.subject),
        Array.from({ length: 51 }, (_, i) => 'Synthetic status ' + (i + 1)),
    );
    assert.equal(new Set(rows.map((x) => x.notificationId)).size, 51);
    assert.deepEqual(await received('watch'), []);
    assert.deepEqual(await received('other'), []);
    console.log('OK 51 ordered notifications across the list limit, no duplicate or unrelated delivery');
}
async function files() {
    const write = (path, body, method = 'PUT') =>
        call('source', '/remote.php/dav/files/fixturesource/' + path, method, body);
    const sample = (role, path) =>
        fetchLatestNextcloudMatch(
            { ...ctx, mayReadSource: async () => true, loadSession: async () => session(role) },
            role,
            'file.new',
            { inFolder: path },
        );
    const event = 'file.new';
    assert.deepEqual(await poll('watch', 'share.received'), []);
    for (const folder of ['Allowed', 'Private']) {
        await write(folder, null, 'MKCOL');
        await call(
            'source',
            '/ocs/v2.php/apps/files_sharing/api/v1/shares?format=json',
            'POST',
            new URLSearchParams({
                path: '/' + folder,
                shareType: '0',
                permissions: '1',
                shareWith: 'fixturewatch',
            }),
        );
    }
    assert.deepEqual((await poll('watch', 'share.received')).map((e) => e.path).sort(), ['/Allowed', '/Private']);
    select('watch', 'nextcloud', '/Allowed');
    assert.deepEqual(await poll('watch', event), []);
    const before = Number(cursors.get('watch:' + event));
    await write('Private/draft.txt', 'hidden');
    assert.deepEqual(await poll('watch', event), []);
    assert.ok(Number(cursors.get('watch:' + event)) > before, 'position moved beyond the hidden-only page');
    await write('Private/confidential.txt', 'hidden');
    await write('Allowed/report.txt', 'allowed');
    const events = await poll('watch', event);
    assert.deepEqual(
        events.map((e) => e.path),
        ['/Allowed/report.txt'],
    );
    assert.doesNotMatch(JSON.stringify(events), /private|confidential/i);
    assert.deepEqual(await poll('watch', event), []);
    const latest = await sample('watch', '/Allowed');
    assert.equal(latest.path, events[0].path);
    assert.doesNotMatch(JSON.stringify(latest), /private|confidential/i);
    assert.equal(await sample('watch', '/Private'), null);
    assert.equal(await sample('other', '/Allowed'), null);
    assert.equal(await accepts('watch', event, events[0]), true);
    select('watch', 'nextcloud', '/Private');
    assert.equal(await accepts('watch', event, events[0]), false);
    assert.equal(await sample('watch', '/Allowed'), null);
    assert.equal((await sample('watch', '/Private')).path, '/Private/confidential.txt');
    select('watch', 'nextcloud', null);
    assert.equal(await sample('watch', '/Private'), null);
    console.log('OK shares, mixed file activity, preview, current grants and queued delivery');
}
const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
async function calendars() {
    const path = '/remote.php/dav/calendars/fixturesource/';
    const xml =
        '<?xml version="1.0" encoding="utf-8" ?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:set><d:prop><d:displayname>Team</d:displayname></d:prop></d:set></c:mkcalendar>';
    await call('source', path + 'team/', 'MKCALENDAR', xml, { 'Content-Type': 'application/xml; charset=utf-8' });
    const now = Date.now();
    async function add(calendar, uid, attr, from = now + 300000) {
        const ics = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//Test Team//Test v1//EN',
            'BEGIN:VEVENT',
            'UID:' + uid,
            'SUMMARY:' + uid,
            attr,
            'DTSTAMP:' + stamp(now),
            'DTSTART:' + stamp(from),
            'DTEND:' + stamp(from + 60000),
            'END:VEVENT',
            'END:VCALENDAR',
            '',
        ].join('\r\n');
        await call('source', path + calendar + '/' + uid + '.ics', 'PUT', ics, {
            'Content-Type': 'text/calendar; charset=utf-8',
        });
    }
    await add('personal', 'private', 'STATUS:CONFIRMED');
    await add('team', 'cancelled', 'STATUS:CANCELLED');
    await add('team', 'recurring', 'RRULE:FREQ=DAILY;COUNT=3', now - 86400000 + 300000);
    for (let n = 0; n < 12; n++) await add('team', 'series-' + n, 'RRULE:FREQ=HOURLY;COUNT=20');
    const event = 'calendar.event.upcoming';
    const read = () => poll('source', event, { leadMinutes: 1210 });
    select('source', 'nextcloud-calendar', 'team');
    const first = await read();
    assert.equal(first.length, 241);
    assert.equal(new Set(first.map((e) => e.uid + '|' + e.startsAt)).size, 241);
    assert.ok(
        first.every((e) => e.calendarUri === 'team' && (e.uid === 'recurring' || e.uid.startsWith('series-'))),
    );
    assert.deepEqual(await read(), []);
    assert.equal(await accepts('source', event, first[0]), true);
    select('source', 'nextcloud-calendar', 'personal');
    assert.equal(await accepts('source', event, first[0]), false);
    assert.deepEqual(
        (await read()).map((e) => e.uid),
        ['private'],
    );
    assert.deepEqual(await read(), []);
    console.log('OK 241 CalDAV occurrences, cancelled appointment skipped, scope change before admission');
}
async function main() {
    await notifications();
    await files();
    await calendars();
}
main().then(
    () => process.exit(0),
    (err) => {
        console.error(
            err.name,
            String(err.message).slice(0, 500),
            String(err.stack)
                .split('\n')
                .find((x) => x.includes('/scenario/'))
                ?.trim(),
        );
        process.exit(1);
    },
);
