// @typecheck
'use strict';

/** The real pollers and integration adapters, with only the OCS transport faked. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../../testUtils/routeHarness').recordDb();
const { installFakeNc, resetFakeNc, json } = require('../../../integrations/nextcloudToolFakes');
const { createNextcloudPollers, _ncActivityCacheReset } = require('./nextcloud');

test.afterEach(() => {
    resetFakeNc();
    _ncActivityCacheReset('feed-owner');
});

function harness() {
    const updates = [];
    const guarded = [];
    const ctx = {
        store: () => ({ updateSubscription: async (id, patch) => { updates.push({ id, ...patch }); } }),
        ncScopeGuard: () => ({ guardedNcCall: async (name, args, who, run) => {
            guarded.push({ name, args, userId: who.userId });
            return run();
        } }),
        nextcloudActivityTools: () => require('../../../integrations/nextcloudActivityTools'),
        nextcloudNotificationsTools: () => require('../../../integrations/nextcloudNotificationsTools'),
    };
    const pollers = createNextcloudPollers(ctx);
    return {
        poll: (event, lastCursor, id = 's') => pollers[event]({ id, userId: 'feed-owner', lastCursor }, { connectorNcUid: 'same-user' }),
        updates, guarded,
    };
}

const numbers = (from, n) => Array.from({ length: n }, (_, i) => from + i);

// Activity Data::getActivityRows selects on id + direction, then
// GroupHelper::sortEvents always puts the newest activity first.
function feed(ids) {
    return installFakeNc(({ url }) => {
        const args = new URL(url).searchParams;
        const since = Number(args.get('since'));
        const asc = args.get('sort') === 'asc';
        const limit = Number(args.get('limit')) || 50;
        const page = asc ? ids.filter(id => id > since).slice(0, limit)
            : ids.filter(id => !since || id < since).slice(-limit);
        const data = page.reverse().map(activity_id => ({ activity_id, type: 'file_created', object_name: '/example.txt' }));
        return json(200, { ocs: { data } });
    });
}

test('activity: more than two full pages after activation, including new arrivals during catch-up', async () => {
    const { poll, updates } = harness();
    const ids = [7, 12];
    const calls = feed(ids);
    assert.deepEqual(await poll('activity.new', null), []);
    assert.equal(updates[0].lastCursor, '12');
    ids.push(...numbers(15, 501));
    const seen = [];
    for (let tick = 0; tick < 3; tick++) {
        const page = await poll('activity.new', updates.at(-1).lastCursor);
        assert.ok(page.length <= 200);
        seen.push(...page.map(e => e.activityId));
        if (!tick) ids.push(520, 521);
    }
    assert.deepEqual(seen, [...numbers(15, 501), 520, 521]);
    assert.deepEqual(updates.map(u => u.lastCursor), ['12', '214', '414', '521']);
    assert.equal(calls.length, 4, 'one bounded read per tick');
    assert.equal((await poll('activity.new', '521')).length, 0);
    assert.equal(updates.length, 4);
});

test('activity: one remote fetch for identical positions, separate reads for lagging subscriptions', async () => {
    const { poll, guarded } = harness();
    const calls = feed(numbers(1, 305));
    const [first, again, recent] = await Promise.all([
        poll('file.new', '0'), poll('activity.new', '0', 'a'), poll('activity.new', '301', 'b'),
    ]);
    assert.deepEqual(first.map(e => e.activityId), numbers(1, 200));
    assert.deepEqual(again.map(e => e.activityId), numbers(1, 200));
    assert.deepEqual(recent.map(e => e.activityId), numbers(302, 4));
    assert.equal(calls.length, 2);
    assert.equal(guarded.length, 3, 'every subscription passes the current scope check, even on cache hits');
});

test('notifications: limit applies to the oldest unseen rows, even in a newest-first response', async () => {
    const { poll, updates } = harness();
    const data = numbers(1, 333).reverse().map(notification_id => ({ notification_id }));
    installFakeNc(() => json(200, { ocs: { data } }));
    const seen = [];
    let cursor = '26';
    for (let tick = 0; tick < 4; tick++) {
        const page = await poll('notification.new', cursor);
        assert.ok(page.length <= 100);
        seen.push(...page.map(e => e.notificationId));
        cursor = updates.at(-1).lastCursor;
    }
    assert.deepEqual(seen, numbers(27, 307));
    assert.deepEqual(updates.map(u => u.lastCursor), ['126', '226', '326', '333']);
});

// Nextcloud 33 lists only the newest 25 pending notifications. IDs are
// instance-wide, so only the signed-in user's confirmed IDs can be fetched.
function cappedNotifications(ids, overrides = {}) {
    const entry = n => ({ notification_id: n, subject: 'Status ' + n });
    const ok = data => json(200, { ocs: { data } });
    return installFakeNc(({ url, method, body }) => {
        const path = new URL(url).pathname;
        if (path.endsWith('/notifications')) return ok(ids.slice(-25).reverse().map(entry));
        if (path.endsWith('/exists')) {
            assert.equal(method, 'POST');
            assert.ok(body.ids.length <= 200);
            return overrides.exists ?? ok(body.ids.filter(id => ids.includes(id)).reverse());
        }
        assert.equal(method, 'GET');
        const id = Number(path.split('/').at(-1));
        assert.ok(ids.includes(id));
        return overrides[id] ?? ok(entry(id));
    });
}

test('notifications: catch up past the real OCS list cap without losing new arrivals or fetching another account’s rows', async () => {
    const { poll, updates } = harness();
    const ids = numbers(5, 120).filter(id => id % 3);
    const calls = cappedNotifications(ids);
    const seen = [];
    for (let tick = 0; tick < 4; tick++) {
        const batch = await poll('notification.new', updates.at(-1)?.lastCursor ?? '0');
        seen.push(...batch.map(e => e.notificationId));
        if (!tick) {
            assert.equal(batch.length, 25);
            assert.equal(calls.length, 27, 'one list, one confirmation and at most 25 detail reads per tick');
            ids.push(125, 126);
        }
    }
    assert.deepEqual(seen, ids);
    assert.equal(updates.at(-1).lastCursor, '126');
});

test('notifications: an overlapping list already covers the gap between accounts', async () => {
    const { poll } = harness();
    const ids = [8, ...numbers(30, 30)];
    const calls = installFakeNc(() => json(200, { ocs: { data: ids.map(notification_id => ({ notification_id })) } }));
    assert.deepEqual((await poll('notification.new', '8')).map(e => e.notificationId), ids.slice(1));
    assert.equal(calls.length, 1);
});

test('notifications: an empty confirmed range advances only that far, then resumes at the next pending ID', async () => {
    const { poll, updates } = harness();
    const calls = cappedNotifications(numbers(211, 26));
    assert.deepEqual(await poll('notification.new', '0'), []);
    assert.deepEqual(updates, [{ id: 's', lastCursor: '200' }]);
    assert.equal(calls.length, 2);
    assert.deepEqual((await poll('notification.new', '200')).map(e => e.notificationId), numbers(211, 26));
    assert.equal(updates.at(-1).lastCursor, '236');
});

test('notifications: an unavailable or inconsistent gap cannot advance the cursor', async () => {
    const { poll, updates } = harness();
    for (const response of [
        { exists: json(503, {}) }, { exists: json(200, { ocs: { data: [90] } }) },
        { 1: json(500, {}) }, { 1: json(200, { ocs: { data: { notification_id: 2 } } }) },
    ]) {
        cappedNotifications(numbers(1, 26), response);
        await assert.rejects(poll('notification.new', '0'));
    }
    assert.deepEqual(updates, []);
});

test('notifications: activation skips old rows and a dismissal during catch-up is not delivered', async () => {
    const { poll, updates } = harness();
    const calls = cappedNotifications(numbers(1, 27), { 1: json(404, {}) });
    assert.deepEqual(await poll('notification.new', null), []);
    assert.deepEqual(updates, [{ id: 's', lastCursor: '27' }]);
    assert.equal(calls.length, 1);
    const rows = await poll('notification.new', '0');
    assert.deepEqual(rows.map(e => e.notificationId), numbers(2, 26));
});

test('notifications: no enabled notifiers is an explicit empty result', async () => {
    const { poll, updates } = harness();
    installFakeNc(() => json(204, null));
    assert.deepEqual(await poll('notification.new', null), []);
    assert.deepEqual(updates, [{ id: 's', lastCursor: '0' }]);
});

for (const name of ['notification.new', 'activity.new']) {
    test(`${name}: overlapping ids produce one event each, in order`, async () => {
        const { poll, updates } = harness();
        installFakeNc(() => json(200, { ocs: { data: [11, 10, 10].map(id => ({ notification_id: id, activity_id: id })) } }));
        const out = await poll(name, '9');
        assert.deepEqual(out.map(e => e.notificationId ?? e.activityId), [10, 11]);
        assert.deepEqual(updates, [{ id: 's', lastCursor: '11' }]);
    });

    test(`${name}: decimal positions keep their precision up to the largest safe id`, async () => {
        const { poll, updates } = harness();
        const max = Number.MAX_SAFE_INTEGER;
        installFakeNc(() => json(200, { ocs: { data: [{ notification_id: max, activity_id: max }] } }));
        const page = await poll(name, String(max - 1));
        assert.deepEqual(page.map(e => e.notificationId ?? e.activityId), [max]);
        assert.deepEqual(updates, [{ id: 's', lastCursor: String(max) }]);
        assert.deepEqual(await poll(name, String(max)), []);
        assert.equal(updates.length, 1);
    });

    test(`${name}: invalid stored position does not fetch or advance`, async () => {
        const { poll, updates } = harness();
        const calls = feed(numbers(1, 10));
        for (const cursor of ['corrupt', ' 1', '1\n', '+1', '-1', '1.0', '1e2', '0x10', '１', '00000000000000001', '9007199254740992']) {
            await assert.rejects(poll(name, cursor), /Invalid Nextcloud feed position/);
        }
        assert.equal(calls.length, 0);
        assert.deepEqual(updates, []);
    });

    test(`${name}: a malformed response is never mistaken for an empty history`, async () => {
        const { poll, updates } = harness();
        installFakeNc(() => json(200, { ocs: { meta: { status: 'failure' }, data: {} } }));
        await assert.rejects(poll(name, null));
        assert.deepEqual(updates, []);
    });

    test(`${name}: an unreadable event id cannot be skipped by moving the cursor beyond it`, async () => {
        const { poll, updates } = harness();
        installFakeNc(() => json(200, { ocs: { data: [10, 'unknown', 8].map(id => ({ notification_id: id, activity_id: id })) } }));
        await assert.rejects(poll(name, '7'));
        assert.deepEqual(updates, []);
    });
}

test('a grouped file activity delivers each file once and keeps sibling paths out of each payload', async () => {
    const { poll, updates } = harness();
    const objects = { 500: '/Shared/report.txt', 501: '/Finance/costs.txt' };
    const item = { activity_id: 303, object_type: 'files', object_id: 501, object_name: objects[501], objects,
        type: 'file_created', user: 'maker', subject: 'maker created Shared/report.txt and Finance/costs.txt',
        message: 'Finance/costs.txt', link: 'https://example.invalid/Finance',
        subject_rich: ['{user} created {file2} and {file1}', { file1: {}, file2: {}, user: {} }] };
    installFakeNc(() => json(200, { ocs: { data: [item, item] } }));
    const events = await poll('file.new', '299');
    assert.deepEqual(events.map(e => [e.id, e.path]), [[500, objects[500]], [501, objects[501]]]);
    assert.doesNotMatch(JSON.stringify(events[0]), /Finance|costs/);
    assert.doesNotMatch(JSON.stringify(events[1]), /Shared|report/);
    assert.equal(updates[0].lastCursor, '303');
    assert.deepEqual(await poll('file.new', '303'), []);
});

test('activation asks for just the newest ID so a descending group cannot replay old files', async () => {
    const { poll, updates } = harness();
    const calls = installFakeNc(({ url }) => {
        const params = new URL(url).searchParams;
        if (params.has('since')) return json(304, {});
        const id = params.get('limit') === '1' ? 303 : 301;
        return json(200, { ocs: { data: [{ activity_id: id, object_type: 'files', type: 'file_created' }] } });
    });
    assert.deepEqual(await poll('file.new', null), []);
    assert.equal(updates[0].lastCursor, '303');
    assert.equal(calls.length, 1);
});
