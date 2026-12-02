// @typecheck
/**
 * After a run, the items that start after this one hear which run ENDED (./coworkRunner.js, ./runEnded.mts): the row
 * the run's lease claimed, not the item's newest row, which belongs to another run as soon as two runs of one item
 * overlap. A run whose row was taken from it says nothing. Without a row (a store that keeps none) the newest row is
 * still announced. The store is the real module with one function replaced; the run itself is handed in.
 *
 * Run: cd server && node --test core/cowork/coworkRunner.announce.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { executeCowork } = require('./coworkRunner');
const { onRunEnded } = require('./runEnded.mts');

const item = /** @type {any} */ ({ id: 'cw-9', userId: 'u1', title: 'Incoming orders', prompt: 'Sort the order.', repeatInterval: null, planId: null, setup: null });

/**
 * Start the item with a run that does `work` with its lease, and answer the runs announced.
 * @param {(lease: import('./runLease.mts').RunLease) => void} work
 */
async function announcedAfter(work) {
    mock.method(require('../../stores/coworkStarts.mts').coworkStarts(), 'latestRunId', async () => 'run-newest');
    const heard = /** @type {string[]} */ ([]);
    const stop = onRunEnded((_item, runId) => { heard.push(runId); });
    const deps = /** @type {any} */ ({
        policyOf: async () => ({ readOnly: false, unattendedApps: null, monthlyBudget: null }), orgRefusal: async () => null, budgetRefusal: async () => null,
        executeTask: async (/** @type {unknown} */ _task, /** @type {{ lease: import('./runLease.mts').RunLease }} */ opts) => { work(opts.lease); },
    });
    try {
        await executeCowork(item, { trigger: { runId: 'run-older' } }, deps);
    } finally {
        stop();
    }
    return heard;
}

afterEach(() => mock.restoreAll());

test('the run that ended is announced, also when a newer run of the item started meanwhile', async () => {
    assert.deepEqual(await announcedAfter((lease) => lease.claimed('run-older')), ['run-older']);
});

test('a run whose row was taken from it announces nothing', async () => {
    const heard = await announcedAfter((lease) => {
        lease.claimed('run-older');
        assert.throws(() => lease.heard({ ours: false, stop: false }));
    });
    assert.deepEqual(heard, []);
});

test('a run without a row of its own still announces the item\'s newest row', async () => {
    assert.deepEqual(await announcedAfter((lease) => lease.claimed(null)), ['run-newest']);
});
