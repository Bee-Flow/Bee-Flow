'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sweepOnce } = require('./retention.mts');

const DAY = 24 * 60 * 60 * 1000;
function deps() {
    const calls = [];
    return {
        calls,
        now: () => 100 * DAY,
        dropReportSnapshotsBefore: async (c) => { calls.push(['reports', c.getTime() / DAY]); return 2; },
        dropFeedbackSnapshotsBefore: async (c) => { calls.push(['feedback', c.getTime() / DAY]); return 1; },
        pruneTimingsBefore: async (c) => { calls.push(['timings', c.getTime() / DAY]); },
    };
}

test('attached conversations of reports and ratings go after the retention; timing rows after theirs', async () => {
    const d = deps();
    assert.equal(await sweepOnce(d, { snapshotDays: 30, timingDays: 14 }), 3);
    assert.deepEqual(d.calls, [['reports', 70], ['feedback', 70], ['timings', 86]]);
});

test('a retention of 0 keeps every attached conversation', async () => {
    const d = deps();
    assert.equal(await sweepOnce(d, { snapshotDays: 0, timingDays: 30 }), 0);
    assert.deepEqual(d.calls, [['timings', 70]]);
});
