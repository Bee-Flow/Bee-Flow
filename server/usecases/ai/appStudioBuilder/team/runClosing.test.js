'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { say } = require('./runClosing.mts');

async function summary(checks) {
    const replies = [], saved = [];
    const run = { input: { locale: 'en', send: (event, data) => replies.push([event, data]) }, findings: [] };
    await say(run, { checks, left: [] }, saved);
    assert.deepEqual(replies, [['message', { content: saved[0] }]]);
    return saved[0];
}

const validation = { id: 'validation', status: 'ok', count: 0 };
const skipped = reason => ({ id: 'tests', status: 'skipped', count: 0, reason });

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
