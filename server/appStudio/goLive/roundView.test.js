'use strict';

/**
 * The round of a check as the publish dialog reads it (goLive/roundView.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/roundView.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { failingNames, newestReport, roundView } = require('./roundView.mts');

test('the round counts what passed of what ran and names the tests that did not', () => {
    const tests = [{ name: 'a', status: 'passed' }, { name: 'b', status: 'failed' }, { name: 'c', status: 'error' }, { status: 'failed' }];
    assert.deepEqual(failingNames(tests), ['b', 'c']);
    assert.deepEqual(failingNames(undefined), []);
    const view = roundView({ verdict: 'failed', reportId: 'r1', jobId: null, tests, at: '2026-12-11T06:01:00.000Z' });
    assert.deepEqual([view.passed, view.total, view.at], [1, 4, '2026-12-11T06:01:00.000Z']);
});

test('the newest report wins whatever its verdict; at the same moment the first given stays', () => {
    const green = { id: 'g', createdAt: '2026-12-11T06:01:00.000Z' };
    const red = { id: 'r', createdAt: '2026-12-11T06:20:00.000Z' };
    assert.equal(newestReport([green, red, null]).id, 'r');
    assert.equal(newestReport([red, green]).id, 'r');
    assert.equal(newestReport([{ id: 'first', createdAt: null }, { id: 'second', createdAt: null }]).id, 'first');
    assert.equal(newestReport([null, null]), null);
});
