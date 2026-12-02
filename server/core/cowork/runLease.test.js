// @typecheck
/**
 * The lease of a run on its row (./runLease.mts): it ends when its owner stopped the run or the row was closed, and a row
 * that cannot be read costs nothing until the row may have been closed.
 *
 * Run: cd server && node --test core/cowork/runLease.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { makeRunLease, LEASE_MS } = require('./runLease.mts');
const { RunStoppedError, RunTakenOverError } = require('./runDeadline.mts');
const { RUN_SILENT_MS } = require('../../stores/coworkRunLive.mts');

/** @param {(runId: string) => Promise<{ ours: boolean, stop: boolean }>} beat */
function lease(beat) {
    const clock = { at: 1000 };
    const control = new AbortController();
    const held = makeRunLease(control, { beat, now: () => clock.at });
    held.claimed('run-1');
    return { held, clock };
}

test('while the row is open and nobody stopped it, the run goes on', async () => {
    const asked = /** @type {string[]} */ ([]);
    const { held } = lease(async (id) => { asked.push(id); return { ours: true, stop: false }; });
    await held.check();
    assert.deepStrictEqual([asked, held.signal.aborted], [['run-1'], false]);
});

test('its owner\'s stop, and a row that was closed, end it with why, and it stays ended', async () => {
    const stopped = lease(async () => ({ ours: true, stop: true })).held;
    await assert.rejects(stopped.check(), RunStoppedError);
    assert.ok(stopped.reasonFor(new Error('cancelled')) instanceof RunStoppedError);
    const taken = lease(async () => ({ ours: false, stop: false })).held;
    await assert.rejects(taken.check(), RunTakenOverError);
    await assert.rejects(taken.check(), RunTakenOverError);
});

test('what follows the run is ended with it, also when it ended first', async () => {
    const ended = /** @type {string[]} */ ([]);
    const { held } = lease(async () => ({ ours: false, stop: false }));
    held.follow(() => ended.push('before'));
    await assert.rejects(held.check());
    held.follow(() => ended.push('after'));
    assert.deepStrictEqual(ended, ['before', 'after']);
});

test('a row that cannot be read costs nothing while nobody can have closed it; after that nothing is done any more', async () => {
    assert.ok(LEASE_MS < RUN_SILENT_MS);
    const { held, clock } = lease(async () => { throw new Error('the database is away'); });
    clock.at += LEASE_MS - 1;
    await held.check();
    clock.at += 1;
    await assert.rejects(held.check(), RunTakenOverError);
});

test('a run without a row of its own is not held to one', async () => {
    const held = makeRunLease(new AbortController(), { beat: async () => { throw new Error('asked'); } });
    held.claimed(null);
    await held.check();
});
