'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const scanTiming = require('../privacy/scanTiming.mts');
const { startPrivacyScanPhase, withSlowPrivacyPhase } = require('./phaseEvents');

let recorded;
beforeEach(() => {
    recorded = [];
    scanTiming._setTimingStore(() => ({ record: async (orgId, kind, ms) => { recorded.push({ orgId, kind, ms }); } }));
});

test('the message check writes down how long it took, for its organisation', async () => {
    const events = [];
    const phase = startPrivacyScanPhase((e, d) => events.push(d), 'short text', { orgId: 'org-a' });
    phase.end();
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].orgId, 'org-a');
    assert.equal(recorded[0].kind, 'message');
    assert.ok(recorded[0].ms >= 0);
    assert.deepEqual(events, [], 'still measured when too quick to show');
});

test('one slow window is visible once, without delaying the check or leaking a timer', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const events = [];
    const phase = startPrivacyScanPhase((_e, d) => events.push(d.status), 'short', { orgId: 'org-a' });
    t.mock.timers.tick(399);
    assert.deepEqual(events, []);
    t.mock.timers.tick(1);
    assert.deepEqual(events, ['start']);
    phase.end();
    phase.end();
    phase.onProgress({ done: 1, total: 3 });
    t.mock.timers.tick(1000);
    assert.deepEqual(events, ['start', 'end']);
    assert.equal(recorded.length, 1);
});

test('without an organisation nothing is written', () => {
    startPrivacyScanPhase(() => {}, 'x').end();
    assert.equal(recorded.length, 0);
});

test('a slow check of tool results shows "checking for personal data" and is written down', async () => {
    const events = [];
    let release;
    const work = new Promise(r => { release = r; });
    const p = withSlowPrivacyPhase((e, d) => events.push({ e, ...d }), { orgId: 'org-a', afterMs: 10 }, () => work.then(() => 'done'));
    await new Promise(r => setTimeout(r, 30));
    release();
    assert.equal(await p, 'done');
    assert.deepEqual(events.map(x => `${x.e}:${x.stage}:${x.status}`), ['phase:privacy_scan_results:start', 'phase:privacy_scan_results:end']);
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].kind, 'tool_results');
});

test('a fast check of tool results shows nothing (no flicker), and is still written down', async () => {
    const events = [];
    assert.equal(await withSlowPrivacyPhase((e, d) => events.push(d), { orgId: 'org-a', afterMs: 1000 }, async () => 'quick'), 'quick');
    assert.deepEqual(events, []);
    assert.equal(recorded.length, 1);
});

test('a failing check still ends its line and passes the error on', async () => {
    const events = [];
    const p = withSlowPrivacyPhase((e, d) => events.push(d), { orgId: null, afterMs: 0 }, async () => {
        await new Promise(r => setTimeout(r, 5));
        throw new Error('guard down');
    });
    await assert.rejects(p, /guard down/);
    assert.deepEqual(events.map(x => x.status), ['start', 'end']);
});
