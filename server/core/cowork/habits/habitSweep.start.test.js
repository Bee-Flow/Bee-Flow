// @typecheck strict
/**
 * The habit sweep's timers: stop() calls off the first sweep after boot as well as the daily one.
 *
 * Run: node --test core/cowork/habits/habitSweep.start.test.js
 */

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useMockedTimers } = require('../../../testUtils/mockedTimers');

const timers = useMockedTimers();
const sweep = require('./habitSweep.mts');

function countingDeps() {
    const seen = { prunes: 0 };
    return {
        seen,
        deps: {
            enabled: async () => true,
            store: { pruneAll: async () => { seen.prunes += 1; }, users: async () => [], forget: async () => {} },
        },
    };
}

test('start() sweeps once after a minute; stop() before then calls that first sweep off', async (t) => {
    t.after(() => sweep.stop());
    const { seen, deps } = countingDeps();
    assert.equal(sweep.start(deps), true);
    sweep.stop();
    await timers.advance(2 * 60_000);
    assert.equal(seen.prunes, 0, 'no sweep after stop()');
});

test('started, the first sweep runs after a minute', async (t) => {
    t.after(() => sweep.stop());
    const { seen, deps } = countingDeps();
    assert.equal(sweep.start(deps), true);
    await timers.advance(60_000);
    assert.equal(seen.prunes, 1);
});
