// @typecheck
'use strict';

/**
 * Google Calendar pollers, driven through a fake ctx and a fake Calendar client.
 *
 * Run: node --test automation/triggerBus/pollers/googleCalendar.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { createGoogleCalendarPollers } = require('./googleCalendar');

function calCtx(list) {
    const updates = [];
    const calls = [];
    const ctx = {
        store: () => ({ updateSubscription: async (id, u) => { updates.push({ id, ...u }); } }),
        googleClient: () => ({ createGoogleApiClient: async () => ({ events: { list: async (p) => { calls.push(p); return list(p); } } }) }),
    };
    return { ctx, updates, calls };
}

test('event.changed bootstrap pages through to nextSyncToken, anchors it and delivers nothing', async () => {
    const { ctx, updates, calls } = calCtx((p) => (p.pageToken
        ? { data: { items: [{ id: 'e2' }], nextSyncToken: 'sync-1' } }
        : { data: { items: [{ id: 'e1' }], nextPageToken: 'p2' } }));
    const out = await createGoogleCalendarPollers(ctx)['event.changed']({ id: 'c1', lastCursor: null }, {});
    assert.deepStrictEqual(out, []);
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(updates, [{ id: 'c1', lastCursor: 'sync-1' }]);
});

test('event.changed with a 410 syncToken clears the cursor', async () => {
    const { ctx, updates } = calCtx(() => { throw Object.assign(new Error('Sync token is no longer valid'), { code: 410 }); });
    const out = await createGoogleCalendarPollers(ctx)['event.changed']({ id: 'c2', lastCursor: 'old' }, {});
    assert.deepStrictEqual(out, []);
    assert.deepStrictEqual(updates, [{ id: 'c2', lastCursor: null }]);
});

test('event.upcoming fires once per event inside the lead window and remembers it', async () => {
    const soon = new Date(Date.now() + 10 * 60_000).toISOString();
    const later = new Date(Date.now() + 18 * 60_000).toISOString();
    const items = [
        { id: 'soon', summary: 'Standup', start: { dateTime: soon } },
        { id: 'later', start: { dateTime: later } },
        { id: 'allday', start: { date: '2026-10-13' } },
        { id: 'done', start: { dateTime: soon } },
    ];
    const { ctx, updates } = calCtx(() => ({ data: { items } }));
    const sub = { id: 'u1', filter: { leadMinutes: 15 }, lastCursor: JSON.stringify({ firedIds: ['done'] }) };
    const out = await createGoogleCalendarPollers(ctx)['event.upcoming'](sub, {});
    assert.deepStrictEqual(out.map(e => e.eventId), ['soon']);
    assert.strictEqual(out[0].calendarId, 'primary');
    assert.deepStrictEqual(updates.map(u => u.id), ['u1']);
    const cursor = JSON.parse(updates[0].lastCursor);
    assert.deepStrictEqual(cursor.firedIds, ['done', 'soon']);
    assert.strictEqual(cursor.starts[1], Date.parse(soon));
    assert.deepStrictEqual(await createGoogleCalendarPollers(ctx)['event.upcoming']({ ...sub, lastCursor: updates[0].lastCursor }, {}), []);
});

test('event.upcoming with includeAllDay lets an all-day event through (it never did)', async () => {
    // Pin the clock ten minutes before a UTC midnight: the all-day event of the next date starts then.
    const now = Date.parse('2026-10-12T23:50:00Z');
    const realNow = Date.now;
    Date.now = () => now;
    try {
        const items = [{ id: 'allday', summary: 'Release day', start: { date: '2026-10-13' }, end: { date: '2026-10-14' } }];
        const run = async (filter) => {
            const { ctx } = calCtx(() => ({ data: { items } }));
            return createGoogleCalendarPollers(ctx)['event.upcoming']({ id: 'u2', filter, lastCursor: null }, {});
        };
        assert.deepStrictEqual((await run({ leadMinutes: 15 })).map(e => e.eventId), [], 'left out by default');
        const out = await run({ leadMinutes: 15, includeAllDay: true });
        assert.deepStrictEqual(out.map(e => e.eventId), ['allday']);
        assert.strictEqual(out[0].minutesUntilStart, 10);
    } finally {
        Date.now = realNow;
    }
});

test('upcoming walks every page, ignores cancellations and keeps more than 200 live ids', async () => {
    const start = { dateTime: new Date(Date.now() + 5 * 60_000).toISOString() };
    const items = Array.from({ length: 309 }, (_, n) => ({ id: 'meeting-' + n, start }));
    const { ctx, updates } = calCtx(p => p.pageToken
        ? { data: { items: [items[0], ...items.slice(250)] } }
        : { data: { items: [...items.slice(0, 250), { id: 'cancelled', start, status: 'cancelled' }], nextPageToken: 'next' } });
    const poll = createGoogleCalendarPollers(ctx)['event.upcoming'];
    const events = await poll({ id: 'a' }, {});
    assert.deepEqual(events.map(e => e.eventId), items.map(e => e.id));
    assert.deepEqual(await poll({ id: 'a', lastCursor: updates.at(-1).lastCursor }, {}), []);
});

test('a partial or non-converging calendar read cannot advance or reset a cursor', async () => {
    const { ctx, updates } = calCtx(() => ({ data: { items: [] } }));
    await assert.rejects(createGoogleCalendarPollers(ctx)['event.changed']({ id: 'c', lastCursor: 'sync' }, {}));
    assert.deepEqual(updates, []);
    const loop = calCtx(() => ({ data: { items: [], nextPageToken: 'repeat' } }));
    await assert.rejects(createGoogleCalendarPollers(loop.ctx)['event.upcoming']({ id: 'c' }, {}));
    assert.deepEqual(loop.updates, []);
    assert.equal(loop.calls.length, 2);
});

test('changed follows the selected calendar and a repeated token leaves the old cursor alone', async () => {
    const sub = { id: 'c', filter: { calendarId: 'work' }, lastCursor: 'sync' };
    const ok = calCtx(() => ({ data: { items: [{ id: 'a' }], nextSyncToken: 'new' } }));
    const [event] = await createGoogleCalendarPollers(ok.ctx)['event.changed'](sub, {});
    assert.equal(ok.calls[0].calendarId, 'work');
    assert.equal(event.calendarId, 'work');
    const loop = calCtx(() => ({ data: { items: [], nextPageToken: 'repeat' } }));
    await assert.rejects(createGoogleCalendarPollers(loop.ctx)['event.changed'](sub, {}), /continuation/);
    assert.equal(loop.calls.length, 2);
    assert.deepEqual(loop.updates, []);
});

test('a busy calendar drains in bounded batches without evicting live ids', async () => {
    const start = { dateTime: new Date(Date.now() + 7 * 60_000).toISOString() };
    const items = Array.from({ length: 595 }, (_, i) => ({ id: 'item-' + i, start }));
    const { ctx, updates } = calCtx(p => {
        const i = Number(p.pageToken || 0);
        return { data: { items: items.slice(i, i + 250), nextPageToken: i < 500 ? String(i + 250) : null } };
    });
    const poll = createGoogleCalendarPollers(ctx)['event.upcoming'];
    const tick = () => poll({ id: 'b', lastCursor: updates.at(-1)?.lastCursor }, {});
    const first = await tick();
    assert.equal(first.length, 500);
    assert.deepEqual([...first, ...await tick()].map(e => e.eventId), items.map(e => e.id));
    assert.deepEqual(await tick(), []);
});

test('calendar cursors drop expired starts and keep exact lead boundaries', () => {
    const { UpcomingWindow } = require('./upcoming.mts');
    const now = Date.now();
    const window = new UpcomingWindow(JSON.stringify({ firedIds: ['before', 'kept'], starts: [now - 60000, now + 60000] }), 15);
    assert.deepEqual(JSON.parse(window.cursor()).firedIds, ['kept']);
    const limit = Date.parse(window.start) + 15 * 60000;
    assert.equal(window.claim('early', new Date(limit + 1).toISOString()), null);
    assert.equal(window.claim('exact', new Date(limit).toISOString()), 15);
    assert.equal(window.claim('exact', new Date(limit).toISOString()), null);
    assert.equal(window.claim('invalid', 'bad time'), null);
});
