// @typecheck
/**
 * The next moment of a repeating Cowork item (./coworkNextRun.mts): one step on the item's own calendar, whatever zone
 * the server runs in, and after downtime the first moment that is still ahead instead of once per missed moment.
 *
 * Run: cd server && node --test stores/coworkNextRun.test.js
 */

'use strict';

// The server's own zone must not matter: these run as on a container (UTC), and some again as on a laptop.
process.env.TZ = 'UTC';

const { test } = require('node:test');
const assert = require('node:assert');

const { nextRunAfter, stepOn, zoneOf } = require('./coworkNextRun.mts');

const DAY = 24 * 3_600_000;
const ams = (/** @type {object} */ over) => ({ timezone: 'Europe/Amsterdam', ...over });
/** The wall clock of a moment in Amsterdam, as "Mon 09:00". @param {string | null} iso */
const wall = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(String(iso)));

test('every Monday at 09:00 stays Monday 09:00 over both clock changes', () => {
    const clock = ams({ daysOfWeek: ['mon'], timeOfDay: '09:00' });
    // 28 March 2027: the clock goes forward. 31 October 2027: it goes back.
    const spring = stepOn(clock, '2027-03-22T08:00:00.000Z');
    assert.strictEqual(spring, '2027-03-29T07:00:00.000Z');
    const autumn = stepOn(clock, '2027-10-25T07:00:00.000Z');
    assert.strictEqual(autumn, '2027-11-01T08:00:00.000Z');
    assert.deepStrictEqual([wall(spring), wall(autumn)], ['Mon 09:00', 'Mon 09:00']);
});

test('daily, weekly, every two weeks and on weekdays keep their time over a clock change, also without a stored time', () => {
    for (const repeatInterval of ['daily', 'weekly', 'biweekly', 'weekdays']) {
        const next = stepOn(ams({ repeatInterval }), '2027-03-27T08:00:00.000Z');
        assert.match(wall(next), / 09:00$/, repeatInterval);
    }
    assert.strictEqual(stepOn(ams({ repeatInterval: 'weekdays', timeOfDay: '09:00' }), '2027-03-26T08:00:00.000Z'), '2027-03-29T07:00:00.000Z', 'Friday to Monday');
});

test('a named weekday does not turn every other week into every week, even over DST and after downtime', () => {
    const monday = '2027-03-22T08:00:00.000Z';
    const friday = '2027-03-26T08:00:00.000Z';
    const later = '2027-04-05T07:00:00.000Z';
    const clock = { repeatInterval: 'biweekly', timeOfDay: '09:00', timezone: 'Europe/Amsterdam' };
    const twice = { ...clock, daysOfWeek: ['mon', 'fri'] };
    assert.strictEqual(stepOn({ ...clock, daysOfWeek: ['mon'] }, monday), later);
    assert.strictEqual(stepOn(twice, monday), friday);
    assert.strictEqual(stepOn(twice, friday), later);
    assert.strictEqual(nextRunAfter(monday, twice, new Date('2027-03-30T12:00Z')), later);
});

test('a moment just after midnight stays on its own day, not on the server\'s', () => {
    // Monday 00:30 in Amsterdam is Sunday 23:30 for the server.
    const next = stepOn(ams({ daysOfWeek: ['mon'], timeOfDay: '00:30' }), '2026-12-06T23:30:00.000Z');
    assert.strictEqual(next, '2026-12-13T23:30:00.000Z');
    assert.strictEqual(wall(next), 'Mon 00:30');
});

test('the 31st comes back after a month that has none, and 29 February after three years without', () => {
    const monthly = ams({ repeatInterval: 'monthly', timeOfDay: '09:00', anchorDay: 31 });
    const days = [];
    let at = /** @type {string | null} */ ('2027-01-31T08:00:00.000Z');
    for (let i = 0; i < 4 && at; i += 1) { at = stepOn(monthly, at); days.push(String(at).slice(0, 10)); }
    assert.deepStrictEqual(days, ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
    assert.strictEqual(stepOn(ams({ repeatInterval: 'yearly', timeOfDay: '09:00', anchorDay: 29 }), '2028-02-29T08:00:00.000Z'), '2029-02-28T08:00:00.000Z');
    assert.strictEqual(stepOn(ams({ repeatInterval: 'quarterly', timeOfDay: '09:00' }), '2026-11-15T08:00:00.000Z'), '2027-02-15T08:00:00.000Z', 'over the year end');
});

test('every hour counts elapsed time, also in the hour that happens twice', () => {
    assert.strictEqual(stepOn(ams({ repeatInterval: 'hourly', timeOfDay: '02:30' }), '2027-10-31T00:30:00.000Z'), '2027-10-31T01:30:00.000Z');
});

test('a time the clock skips runs an hour later that day and is back the day after', () => {
    const clock = ams({ repeatInterval: 'daily', timeOfDay: '02:30' });
    const skipped = /** @type {string} */ (stepOn(clock, '2027-03-27T01:30:00.000Z'));
    assert.match(wall(skipped), / 03:30$/);
    assert.match(wall(stepOn(clock, skipped)), / 02:30$/);
});

test('an unknown zone or none counts in the default one; an unreadable moment has no next', () => {
    assert.strictEqual(zoneOf('Mars/Olympus'), 'Europe/Amsterdam');
    assert.strictEqual(stepOn({ repeatInterval: 'daily' }, '2027-03-27T08:00:00.000Z'), '2027-03-28T07:00:00.000Z');
    assert.strictEqual(stepOn(ams({ repeatInterval: 'daily' }), 'not a date'), null);
});

test('an item that is on time moves one step', () => {
    assert.strictEqual(nextRunAfter('2026-11-23T08:00:00Z', ams({ repeatInterval: 'hourly' }), new Date('2026-11-23T08:00:30Z')), '2026-11-23T09:00:00.000Z');
});

test('an hourly item three days behind lands on the first hour still ahead, not one hour on', () => {
    assert.strictEqual(nextRunAfter('2026-11-20T08:00:00Z', ams({ repeatInterval: 'hourly' }), new Date('2026-11-23T08:20:00Z')), '2026-11-23T09:00:00.000Z');
});

test('a daily item keeps its time of day across the skipped days, also over a clock change', () => {
    const now = new Date('2027-03-30T12:00:00Z');
    const next = /** @type {string} */ (nextRunAfter('2027-03-26T06:30:00Z', ams({ repeatInterval: 'daily' }), now));
    assert.ok(new Date(next) > now && new Date(next).getTime() - now.getTime() <= DAY, 'the first such moment ahead');
    assert.match(wall(next), / 07:30$/);
});

test('a days-of-week item skips to the next allowed day ahead', () => {
    const next = nextRunAfter('2026-11-02T08:00:00Z', ams({ daysOfWeek: ['mon', 'thu'] }), new Date('2026-11-23T12:00:00Z'));
    assert.strictEqual(wall(next), 'Thu 09:00');
    assert.strictEqual(String(next).slice(0, 10), '2026-11-26');
});

test('a moment exactly at "now" counts as passed: the item never lands on the moment it just ran', () => {
    assert.strictEqual(nextRunAfter('2026-11-23T08:00:00Z', ams({ repeatInterval: 'hourly' }), new Date('2026-11-23T09:00:00Z')), '2026-11-23T10:00:00.000Z');
});

test('a one-off, and a repeat nobody knows, have no next moment', () => {
    const now = new Date('2026-11-23T08:00:00Z');
    assert.strictEqual(nextRunAfter('2026-11-20T08:00:00Z', ams({}), now), null);
    assert.strictEqual(nextRunAfter('2026-11-20T08:00:00Z', ams({ repeatInterval: 'never-heard-of', daysOfWeek: [] }), now), null);
});

test('the catch-up is bounded: an item years behind ends somewhere instead of spinning', () => {
    const next = /** @type {string} */ (nextRunAfter('2010-01-01T00:00:00Z', ams({ repeatInterval: 'hourly' }), new Date('2026-11-23T08:00:00Z')));
    assert.ok(new Date(next) < new Date('2026-11-23T08:00:00Z'), 'still behind: the next tick goes on from here');
});
