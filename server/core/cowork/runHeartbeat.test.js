// @typecheck
/**
 * A run says it is alive while it goes on (./runHeartbeat.mts), and its owner's Stop from another server reaches it.
 *
 * Run: cd server && node --test core/cowork/runHeartbeat.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { withHeartbeat } = require('./runHeartbeat.mts');
const { startRunDeadline, RunStoppedError } = require('./runDeadline.mts');

const pause = (/** @type {number} */ ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('it says so while the work goes on, and no longer once it ended, also when it threw', async () => {
    let beats = 0;
    const deps = { beat: async () => { beats += 1; return { stop: false }; }, everyMs: 5, firstMs: 1 };
    assert.strictEqual(await withHeartbeat('s1', async () => { await pause(40); return 'done'; }, deps), 'done');
    assert.ok(beats >= 2);
    const after = beats;
    await assert.rejects(withHeartbeat('s1', async () => { throw new Error('boom'); }, deps), /boom/);
    await pause(30);
    assert.strictEqual(beats, after);
});

test('a stop asked on another server aborts the run here, as its owner\'s own stop', async () => {
    const run = startRunDeadline(60_000, { itemId: 's2' });
    await withHeartbeat('s2', async () => { await pause(30); }, { beat: async () => ({ stop: true }), everyMs: 5, firstMs: 1 });
    assert.ok(run.signal.reason instanceof RunStoppedError);
    run.clear();
});

test('a heartbeat that cannot be written costs the run nothing', async () => {
    assert.strictEqual(await withHeartbeat('s3', async () => { await pause(20); return 1; }, { beat: async () => { throw new Error('db down'); }, everyMs: 5, firstMs: 1 }), 1);
});
