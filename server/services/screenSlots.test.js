'use strict';

/**
 * The slots the headless screens share (services/screenSlots.mts): above STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY
 * a draw waits in the queue in the order it came, and never fails for it; 0 is unlimited.
 *
 * Run: cd server && node --test services/screenSlots.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { withScreenSlot, screenSlotsState, screenConcurrency } = require('./screenSlots.mts');

function gate() {
    let open;
    const opened = new Promise((resolve) => { open = resolve; });
    return { open, opened };
}

test('the default is two at once', () => {
    delete process.env.STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY;
    assert.equal(screenConcurrency(), 2);
});

test('above the limit the draws wait in the queue, in order, and all of them finish', async () => {
    process.env.STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY = '2';
    const gates = [gate(), gate(), gate(), gate()];
    const started = [];
    const runs = gates.map((g, i) => withScreenSlot(async () => { started.push(i); await g.opened; return i; }));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(started, [0, 1], 'two run, the others wait');
    assert.deepEqual(screenSlotsState(), { active: 2, waiting: 2 });
    gates[0].open();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(started, [0, 1, 2], 'the first that waited takes the freed slot');
    gates.slice(1).forEach((g) => g.open());
    assert.deepEqual(await Promise.all(runs), [0, 1, 2, 3], 'none failed');
    assert.deepEqual(screenSlotsState(), { active: 0, waiting: 0 });
});

test('a draw that throws gives its slot back', async () => {
    process.env.STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY = '1';
    await assert.rejects(withScreenSlot(async () => { throw new Error('boom'); }), /boom/);
    assert.equal(await withScreenSlot(async () => 'next'), 'next');
    assert.deepEqual(screenSlotsState(), { active: 0, waiting: 0 });
});

test('0 is unlimited', async () => {
    process.env.STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY = '0';
    const gates = Array.from({ length: 6 }, gate);
    const started = [];
    const runs = gates.map((g, i) => withScreenSlot(async () => { started.push(i); await g.opened; }));
    await new Promise((r) => setImmediate(r));
    assert.equal(started.length, 6);
    gates.forEach((g) => g.open());
    await Promise.all(runs);
    delete process.env.STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY;
});
