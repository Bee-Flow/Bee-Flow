'use strict';

/**
 * A test as lists show it (appTests/testSummary.mts): its words as a key with values, what it counts
 * for, and how many actions confirmed tests cover.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appTests/testSummary.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { testSummary, actionCoverageOf } = require('./testSummary.mts');

const def = { actions: { a_named: { kind: 'sequence', name: 'Intake', steps: [] }, a_plain: { kind: 'sequence', steps: [] }, a_third: { kind: 'toast' } } };

const row = (over = {}) => ({
    id: 't1', kind: 'action', target: { actionId: 'a_named' }, targetKey: 'a_named', name: 'Intake works', spec: { expect: [{ path: 'vars.x', op: 'eq', value: 1 }] },
    revision: 2, origin: 'author', intent: null, confirmedBy: null, lastStatus: null, lastRunAt: null, lastRunId: null, updatedAt: null, ...over,
});

test('a test of a named action carries the name as a value; an unnamed one carries no id', () => {
    const named = testSummary(row(), def);
    assert.deepEqual([named.label, named.labelKey, named.labelValues], ['Action "Intake"', 'studio_tests.label_action_named', { name: 'Intake' }]);
    assert.equal(named.status, 'not_run');
    const plain = testSummary(row({ target: { actionId: 'a_plain' }, targetKey: 'a_plain' }), def);
    assert.deepEqual([plain.labelKey, plain.labelValues], ['studio_tests.label_action', {}]);
    assert.doesNotMatch(plain.label, /a_plain/);
});

test('a test of a kind this server does not know says so by key', () => {
    const out = testSummary(row({ kind: 'later_kind', targetKey: 'x' }), def);
    assert.equal(out.labelKey, 'studio_tests.label_unknown_kind');
});

test('what a test counts for, in English and as a key', () => {
    const confirmed = testSummary(row({ intent: 'An intake adds a row', confirmedBy: 'owner' }), def);
    assert.deepEqual([confirmed.coverage, confirmed.coverageKey, confirmed.confirmed], ['confirmed', 'studio_tests.confirmed', true]);
    const smoke = testSummary(row({ spec: { expect: [{ path: 'ok', op: 'eq', value: true }] }, intent: 'x', confirmedBy: 'owner' }), def);
    assert.equal(smoke.coverage, 'smoke');
    assert.equal(testSummary(row({ origin: 'characterise' }), def).coverageKey, 'studio_tests.characterisation');
});

test('only a confirmed test covers its action', () => {
    const all = [
        row({ intent: 'An intake adds a row', confirmedBy: 'owner' }),
        row({ id: 't2', target: { actionId: 'a_plain' }, targetKey: 'a_plain' }),
    ];
    assert.deepEqual(actionCoverageOf(def, all), { total: 3, covered: 1, uncovered: ['a_plain', 'a_third'] });
});
