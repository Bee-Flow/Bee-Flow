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

    test(`${name}: invalid stored position does not fetch or advance`, async () => {
        const { poll, updates } = harness();
        const calls = feed(numbers(1, 10));
        await assert.rejects(poll(name, 'corrupt'));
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
