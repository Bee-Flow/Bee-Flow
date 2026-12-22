'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { say, summarize } = require('./runClosing.mts');
const { settle } = require('./runSaving.mts');

async function summary(checks) {
    const replies = [], saved = [];
    const run = { input: { locale: 'en', send: (event, data) => replies.push([event, data]) }, findings: [] };
    await say(run, { checks, left: [] }, saved);
    assert.deepEqual(replies, [['message', { content: saved[0] }]]);
    return saved[0];
}

const validation = { id: 'validation', status: 'ok', count: 0 };
const skipped = reason => ({ id: 'tests', status: 'skipped', count: 0, reason });

test('a failed repair counts once and stops counting after a successful retry', async () => {
    const row = { id: 'tests', kind: 'tests', title: 'Tests', state: 'done', parts: 1 };
    const run = {
        input: { deps: { logUsage: async () => {} } },
        rows: new Map([[row.id, row]]), rowOf: () => row, emit: (agent, change) => Object.assign(agent, change),
        finished: new Set([row.id]), unfinished: new Set(), failedFixes: new Map(),
        left: [], checks: [], findings: [], budget: { used: () => ({ tokens: 0 }) },
    };
    const result = { end: 'failed', error: { key: 'studio_team.why_rounds' }, turn: {}, usageTotals: {}, startedAt: Date.now() };
    for (let i = 0; i < 2; i++) {
        await settle(run, row, result, { fix: true });
        const status = summarize(run, true);
        assert.deepEqual([status.finished, status.failed], [0, 1]);
        assert.deepEqual(status.left.map(item => item.key), ['studio_team.left_fix_failed']);
    }
    await settle(run, row, { ...result, end: 'finished' }, { fix: true });
    const status = summarize(run, true);
    assert.deepEqual([status.finished, status.failed, status.left, row.error], [1, 0, [], null]);
});

test('the team names missing test coverage alongside the checks that ran', async () => {
    const text = await summary([validation, skipped('none')]);
    assert.match(text, /The checks that ran passed\./);
    assert.match(text, /No saved tests ran\./);
    assert.doesNotMatch(text, /whole app passed/);
    const all = await summary([validation, { id: 'tests', status: 'ok', count: 0 }]);
    assert.match(all, /whole app passed/);
    assert.doesNotMatch(all, /No saved tests/);
});

test('owner-only checks and errors are visible even when no check produced findings', async () => {
    const owner = await summary([skipped('owner')]);
    assert.match(owner, /owner still needs to run/);
    assert.doesNotMatch(owner, /passed/);
    const error = await summary([skipped('error')]);
    assert.match(error, /could not run/);
    assert.doesNotMatch(error, /passed/);
    const failed = await summary([{ id: 'tests', status: 'failed', count: 0 }]);
    assert.match(failed, /problems \(1\)/);
    assert.doesNotMatch(failed, /passed/);
});
