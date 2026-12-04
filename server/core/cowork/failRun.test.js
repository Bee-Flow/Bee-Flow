// @typecheck
/**
 * A failed run moves its item's clock before it closes its row (./failRun.mts). When that move throws, the row is
 * closed all the same (it would read "Running" until the reaper), the error is logged, and an item whose own moment it
 * was is switched off, so the moment that did not move is not run again on every tick.
 *
 * Run: cd server && node --test core/cowork/failRun.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { failRun } = require('./failRun.mts');
const { RunCodeError } = require('./runCodes.mts');

/** A store whose clock writes throw. */
function brokenClock() {
    const calls = /** @type {Array<[string, ...unknown[]]>} */ ([]);
    const store = {
        advanceSchedule: async () => { calls.push(['advance']); throw new Error('clock write failed'); },
        finishOneOff: async () => { calls.push(['finishOneOff']); throw new Error('clock write failed'); },
        passMoment: async () => { calls.push(['passMoment']); throw new Error('clock write failed'); },
        updateTask: async (/** @type {string} */ id, /** @type {unknown} */ updates) => { calls.push(['updateTask', id, updates]); },
        markError: async (/** @type {string} */ id, /** @type {Error} */ err, /** @type {any} */ close) => { calls.push(['markError', id, err.message, close?.runId]); return true; },
    };
    return { calls, store };
}

// 'stopped' is a neutral end: no notice goes out, so nothing here reaches the notification store.
const stopped = () => new RunCodeError('stopped', 'Stopped by its owner.');
const repeating = { id: 'cw-1', userId: 'u1', repeatInterval: 'daily', daysOfWeek: null, nextRunAt: '2026-12-04T08:00:00.000Z' };

test('the clock cannot move: the row closes anyway, and the item whose moment it was is switched off first', async () => {
    const { calls, store } = brokenClock();
    await failRun(repeating, stopped(), { store, close: { runId: 'run-1' } });
    assert.deepEqual(calls, [
        ['advance'],
        ['updateTask', 'cw-1', { isActive: false }],
        ['markError', 'cw-1', 'Stopped by its owner.', 'run-1'],
    ]);
});

test('a one-off whose end cannot be written closes its row the same way', async () => {
    const { calls, store } = brokenClock();
    await failRun({ ...repeating, repeatInterval: null }, stopped(), { store, close: { runId: 'run-2' } });
    assert.deepEqual(calls.map((c) => c[0]), ['finishOneOff', 'updateTask', 'markError']);
});

test('a run by hand moves no moment of its own: its row closes and the item stays on', async () => {
    const { calls, store } = brokenClock();
    await failRun(repeating, stopped(), { manual: true, store, close: { runId: 'run-3' } });
    assert.deepEqual(calls.map((c) => c[0]), ['passMoment', 'markError']);
});
