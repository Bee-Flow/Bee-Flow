// @typecheck
/**
 * Stopping a run by its owner (./runDeadline.mts stopLiveRun): the run's own signal aborts with the reason that it was
 * stopped, only the run of that item is reached, and a finished run can no longer be stopped.
 *
 * Run: cd server && node --test core/cowork/runDeadline.stop.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { startRunDeadline, stopLiveRun, RunStoppedError } = require('./runDeadline.mts');

test('stopping an item aborts its run with the stopped reason, and only that run', () => {
    const mine = startRunDeadline(60_000, { itemId: 'item-a' });
    const other = startRunDeadline(60_000, { itemId: 'item-b' });
    try {
        assert.strictEqual(stopLiveRun('item-a'), true);
        assert.strictEqual(mine.signal.aborted, true);
        assert.ok(mine.signal.reason instanceof RunStoppedError);
        assert.throws(() => mine.check(), RunStoppedError);
        const sdkAbort = Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
        assert.ok(mine.reasonFor(sdkAbort) instanceof RunStoppedError);
        assert.strictEqual(other.signal.aborted, false);
    } finally {
        mine.clear();
        other.clear();
    }
});

test('a run that is over, or never existed, cannot be stopped', () => {
    const run = startRunDeadline(60_000, { itemId: 'item-c' });
    run.clear();
    assert.strictEqual(stopLiveRun('item-c'), false);
    assert.strictEqual(stopLiveRun('nothing'), false);
});

test('a run without an item id is not reachable by stop', () => {
    const run = startRunDeadline(60_000);
    try {
        assert.strictEqual(stopLiveRun('undefined'), false);
        assert.strictEqual(run.signal.aborted, false);
    } finally {
        run.clear();
    }
});
