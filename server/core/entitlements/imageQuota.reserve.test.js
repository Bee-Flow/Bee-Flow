'use strict';

/**
 * Reserving images before they are generated: parallel calls of one user
 * never get more than the limit leaves, and a used-up limit says when the
 * next image is possible.
 *
 * Run: cd server && node --test core/entitlements/imageQuota.reserve.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const userStore = require('../../stores/userStore');
const usageStore = require('../../stores/usageStore');
const { reserveImages } = require('./imageQuota.mts');

function stub(t, { userLimits = null, orgLimits = null, used = {}, oldest = null }) {
    const counts = { hour: 0, day: 0, week: 0, month: 0, ...used };
    t.mock.method(userStore, 'getImageLimitInputs', async () => ({ userLimits, groupLimits: [], orgLimits }));
    t.mock.method(usageStore, 'getUserImageCounts', async () => ({ ...counts }));
    const resetCalls = [];
    t.mock.method(usageStore, 'getImageWindowResetAt', async (userId, windowMs, offset) => {
        resetCalls.push({ userId, windowMs, offset });
        return oldest;
    });
    return { counts, resetCalls };
}

test('four parallel reservations with one image left: exactly one is granted', async (t) => {
    stub(t, { userLimits: { day: 5 }, used: { day: 4 } });
    const results = await Promise.all([1, 2, 3, 4].map(() => reserveImages('u-par', 1)));
    const granted = results.filter((r) => 'reservation' in r);
    assert.equal(granted.length, 1);
    assert.equal(granted[0].reservation.granted, 1);
    assert.equal(results.filter((r) => 'reached' in r).length, 3);
    for (const r of granted) r.reservation.release();
});

test('a request for more than is left is cut to what is left, and says what remains', async (t) => {
    stub(t, { userLimits: { day: 5 }, used: { day: 2 } });
    const r = await reserveImages('u-cut', 4);
    assert.equal(r.reservation.granted, 3);
    assert.deepEqual(r.reservation.remaining, { window: 'day', limit: 5, left: 0 });
    r.reservation.release();
});

test('released reservations free their images again', async (t) => {
    stub(t, { userLimits: { day: 2 } });
    const first = await reserveImages('u-rel', 2);
    assert.equal(first.reservation.granted, 2);
    const blocked = await reserveImages('u-rel', 1);
    assert.ok('reached' in blocked);
    first.reservation.release();
    const again = await reserveImages('u-rel', 1);
    assert.equal(again.reservation.granted, 1);
    again.reservation.release();
});

test('no limit: everything asked for is granted and nothing remains to report', async (t) => {
    stub(t, {});
    const r = await reserveImages('u-free', 3);
    assert.equal(r.reservation.granted, 3);
    assert.equal(r.reservation.remaining, null);
    r.reservation.release();
});

test('a used-up limit names the window and the moment the next image is possible', async (t) => {
    const oldest = new Date('2026-11-27T08:00:00Z');
    const { resetCalls } = stub(t, { orgLimits: { day: 3 }, used: { day: 3 }, oldest });
    const r = await reserveImages('u-full', 1);
    assert.equal(r.reached.window, 'day');
    assert.equal(r.reached.limit, 3);
    assert.equal(r.reached.resetAt, new Date(oldest.getTime() + 86_400_000).toISOString());
    assert.equal(resetCalls[0].offset, 0);
});
