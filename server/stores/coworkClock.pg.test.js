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

test('saving a monthly item keeps the day it was set to while its date stays the same, and counts from a new date', async () => {
    const s = await item({ repeatInterval: 'monthly', timezone: 'Europe/Amsterdam', nextRunAt: '2027-02-28T09:00:00.000Z', anchorDay: 31 });
    const anchor = async () => (await fresh(s.id)).anchorDay;
    await store.updateSchedule(s.id, { nextRunAt: '2027-02-28T09:00:00.000Z', repeatInterval: 'monthly' });
    assert.strictEqual(await anchor(), 31, 'saved as it was');
    await store.updateSchedule(s.id, { nextRunAt: '2027-02-28T15:30:00.000Z' });
    assert.strictEqual(await anchor(), 31, 'another hour');
    await store.updateSchedule(s.id, { title: 'Month end' });
    assert.strictEqual(await anchor(), 31);
    await store.updateSchedule(s.id, { nextRunAt: '2027-02-20T09:00:00.000Z' });
    assert.strictEqual(await anchor(), null, 'another day');
    const weekly = await item({ repeatInterval: 'weekly', nextRunAt: '2027-02-28T09:00:00.000Z', anchorDay: 7 });
    await store.updateSchedule(weekly.id, { nextRunAt: '2027-02-28T09:00:00.000Z', repeatInterval: 'monthly' });
    assert.strictEqual((await fresh(weekly.id)).anchorDay, null, 'it was not a day of the month before');
});

test('a one-off that ran is over, also when its row says no more than that it is off', async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const s = await item({ nextRunAt: past });
    await store.updateSchedule(s.id, { isActive: false, inactiveReason: 'owner' });
    assert.strictEqual((await fresh(s.id)).inactiveReason, 'owner', 'paused, and it never ran');
    const runId = await store.markRunning(s.id, { triggerKind: 'manual' });
    await store.markError(s.id, new Error('You stopped this run.'), { runId, outcome: { kind: 'stopped' } });
    assert.strictEqual((await fresh(s.id)).inactiveReason, 'ended');
    const daily = await item({ nextRunAt: past, repeatInterval: 'daily' });
    await store.updateSchedule(daily.id, { isActive: false, inactiveReason: 'owner' });
    await pg.query('UPDATE cowork_schedules SET last_run_at = NOW() WHERE id = $1', [daily.id]);
    assert.strictEqual((await fresh(daily.id)).inactiveReason, 'owner');
});
