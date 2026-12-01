// @typecheck
/**
 * The clock of an item on its row (./coworkClock.mts, PGlite behind db.js): it moves on its own calendar, a new moment
 * its owner saved meanwhile stays, and a one-off is over only once its moment has passed.
 *
 * Run: cd server && node --test stores/coworkClock.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { coworkStoreOnPglite } = require('./coworkStore.testkit');

const { pg, store } = coworkStoreOnPglite();
const { makeCoworkClock } = require('./coworkClock.mts');

const clockAt = (/** @type {string} */ now) => makeCoworkClock({ ready: () => store.initDB(), now: () => new Date(now) });
const item = async (/** @type {object} */ over = {}) => /** @type {any} */ (await store.createSchedule({
    userId: 'u-clock', title: 'Weekly', prompt: 'Tell me.', timezone: 'Europe/Amsterdam', ...over,
}));
const fresh = async (/** @type {string} */ id) => /** @type {any} */ (await store.getSchedule(id));

test('a weekly item keeps its hour over the clock change, whatever the caller still held', async () => {
    const s = await item({ daysOfWeek: ['mon'], timeOfDay: '09:00', nextRunAt: '2027-03-22T08:00:00.000Z' });
    assert.strictEqual(await clockAt('2027-03-22T08:01:00Z').advanceSchedule(s.id, s.nextRunAt, null, ['mon']), '2027-03-29T07:00:00.000Z');
});

test('the 31st comes back after February, also over several runs', async () => {
    const s = await item({ repeatInterval: 'monthly', timeOfDay: '09:00', nextRunAt: '2027-01-31T08:00:00.000Z' });
    assert.strictEqual(await clockAt('2027-01-31T08:01:00Z').advanceSchedule(s.id), '2027-02-28T08:00:00.000Z');
    assert.strictEqual(await clockAt('2027-02-28T08:01:00Z').advanceSchedule(s.id), '2027-03-31T07:00:00.000Z');
    await store.updateSchedule(s.id, { nextRunAt: '2027-04-15T07:00:00.000Z' });
    assert.strictEqual(await clockAt('2027-04-15T07:01:00Z').advanceSchedule(s.id), '2027-05-15T07:00:00.000Z', 'a new moment is a new day of the month');
});

test('a new time its owner saved while it ran stays', async () => {
    const s = await item({ repeatInterval: 'daily', timeOfDay: '09:00', nextRunAt: '2027-01-10T08:00:00.000Z' });
    await store.updateSchedule(s.id, { nextRunAt: '2027-01-20T08:00:00.000Z' });
    assert.strictEqual(await clockAt('2027-01-10T08:05:00Z').advanceSchedule(s.id, '2027-01-10T08:00:00.000Z', 'daily'), '2027-01-20T08:00:00.000Z');
});

test('a one-off run by hand before its time still runs at its time; one whose moment passed is over', async () => {
    const ahead = await item({ nextRunAt: new Date(Date.now() + 3_600_000).toISOString() });
    await store.finishOneOff(ahead.id);
    assert.strictEqual((await fresh(ahead.id)).isActive, true);
    const past = await item({ nextRunAt: new Date(Date.now() - 1000).toISOString() });
    await store.finishOneOff(past.id);
    const over = await fresh(past.id);
    assert.deepStrictEqual([over.isActive, over.inactiveReason], [false, 'ended']);
});

test('an update says why an item is off, and nothing once it is on', async () => {
    const s = await item({ repeatInterval: 'daily', nextRunAt: '2027-01-10T08:00:00.000Z' });
    await store.updateSchedule(s.id, { isActive: false, inactiveReason: 'owner' });
    assert.strictEqual((await fresh(s.id)).inactiveReason, 'owner');
    await store.updateSchedule(s.id, { isActive: false });
    assert.strictEqual((await fresh(s.id)).inactiveReason, null, 'only its owner\'s own pause is the owner\'s');
    await store.updateSchedule(s.id, { isActive: false, lastStatus: 'needs_reauth' });
    assert.strictEqual((await fresh(s.id)).inactiveReason, 'sign_in');
    await store.updateSchedule(s.id, { isActive: false, inactiveReason: 'review' });
    assert.strictEqual((await fresh(s.id)).inactiveReason, 'review');
    await store.updateSchedule(s.id, { isActive: true });
    const on = await pg.query('SELECT inactive_reason FROM cowork_schedules WHERE id = $1', [s.id]);
    assert.strictEqual(/** @type {any} */ (on.rows[0]).inactive_reason, null);
});
