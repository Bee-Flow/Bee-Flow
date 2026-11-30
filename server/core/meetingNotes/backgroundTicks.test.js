// @typecheck
'use strict';
/**
 * Meeting notes start their own background work from boot (Talk, Google Meet,
 * Teams, the transcription reaper), so it runs on an install without the
 * Automations module too. Started once, each tick behind the meetingNotes
 * module gate and never on top of itself.
 *
 * Run: cd server && node --test core/meetingNotes/backgroundTicks.test.js
 */
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const ticks = require('./backgroundTicks.mts');

test.afterEach(() => ticks.stop());

test('boot starts the Teams, Google Meet and Talk imports and the transcription reaper, once', () => {
    /** @type {Array<[string, number]>} */
    const scheduled = [];
    const every = (/** @type {() => unknown} */ fn, /** @type {number} */ ms) => { scheduled.push([typeof fn, ms]); return setInterval(() => {}, 1 << 30); };
    const names = ticks.start({ every });
    assert.deepEqual(names, ['processTalkAutoRecord', 'processGmeetAutoImport', 'processTeamsAutoImport', 'reapStuckTranscriptions']);
    assert.deepEqual(scheduled.map(([, ms]) => ms), [60_000, 120_000, 120_000, 900_000]);
    assert.deepEqual(ticks.start({ every }), [], 'a second start starts nothing');
});

test('a slow pass skips the next tick instead of running on top of itself', async () => {
    /** @type {Array<() => Promise<unknown>>} */
    const fired = [];
    let running = 0;
    let calls = 0;
    let release = () => {};
    /** @type {() => void} */
    let started = () => {};
    const startedOnce = new Promise((r) => { started = () => r(undefined); });
    const slow = () => { running += 1; calls += 1; started(); return new Promise((r) => { release = () => { running -= 1; r(undefined); }; }); };
    ticks.start({ ticks: [['slowPass', slow, 1000]], every: (fn) => { fired.push(/** @type {() => Promise<unknown>} */ (fn)); return setInterval(() => {}, 1 << 30); } });
    const first = fired[0]();
    await startedOnce;
    await fired[0]();
    assert.equal(calls, 1, 'the second tick did not start the pass again');
    assert.equal(running, 1);
    release();
    await first;
});
