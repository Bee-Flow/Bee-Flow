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
const { startRunDeadline, stopLiveRun, RunStoppedError, RunTakenOverError } = require('./runDeadline.mts');

const pause = (/** @type {number} */ ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('it says so while the work goes on, and no longer once it ended, also when it threw', async () => {
    let beats = 0;
    const deps = { beat: async () => { beats += 1; return { ours: true, stop: false }; }, everyMs: 5, firstMs: 1 };
    assert.strictEqual(await withHeartbeat('s1', async (lease) => { lease.claimed('run-1'); await pause(40); return 'done'; }, deps), 'done');
    assert.ok(beats >= 2);
    const after = beats;
    await assert.rejects(withHeartbeat('s1', async () => { throw new Error('boom'); }, deps), /boom/);
    await pause(30);
    assert.strictEqual(beats, after);
});

test('a stop asked on another server aborts the run here, as its owner\'s own stop', async () => {
    await withHeartbeat('s2', async (lease) => {
        lease.claimed('run-2');
        const run = startRunDeadline(60_000, { lease });
        await pause(30);
        assert.ok(run.signal.reason instanceof RunStoppedError);
        run.clear();
    }, { beat: async () => ({ ours: true, stop: true }), everyMs: 5, firstMs: 1 });
});

test('a run whose row was closed hears it and stops, saying nothing of its owner', async () => {
    await withHeartbeat('s4', async (lease) => {
        lease.claimed('run-4');
        const run = startRunDeadline(60_000, { lease });
        await pause(30);
        assert.ok(run.reasonFor(new Error('Request was aborted.')) instanceof RunTakenOverError);
        run.clear();
    }, { beat: async () => ({ ours: false, stop: false }), everyMs: 5, firstMs: 1 });
});

test('Stop on this server reaches a run before it claimed its row, and both runs of one item', async () => {
    await withHeartbeat('s5', async (first) => withHeartbeat('s5', async (second) => {
        assert.strictEqual(stopLiveRun('s5'), true);
        await assert.rejects(first.check(), RunStoppedError);
        await assert.rejects(second.check(), RunStoppedError);
    }));
    assert.strictEqual(stopLiveRun('s5'), false, 'over');
});

test('a heartbeat that cannot be written costs the run nothing', async () => {
    assert.strictEqual(await withHeartbeat('s3', async (lease) => { lease.claimed('run-3'); await pause(20); return 1; }, { beat: async () => { throw new Error('db down'); }, everyMs: 5, firstMs: 1 }), 1);
});
