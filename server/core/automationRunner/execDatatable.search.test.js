// @typecheck strict
/**
 * A `search` condition whose value holds no word ("-", spaces) counts as a
 * condition that resolved to nothing: such a search filters nothing, so it
 * would turn a delete or update step into one on every row. The step then
 * skips like any other unresolved condition (execDatatable.test.js covers the
 * skip itself).
 *
 * Run: cd server && node --test core/automationRunner/execDatatable.search.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { _test } = require('./execDatatable');

const { isEmptyCondition } = _test;

test('a search without a word is an empty condition', () => {
    assert.strictEqual(isEmptyCondition({ op: 'search', value: ' - ' }), true);
    assert.strictEqual(isEmptyCondition({ op: 'search', value: '   ' }), true);
    assert.strictEqual(isEmptyCondition({ op: 'search', value: '' }), true);
    assert.strictEqual(isEmptyCondition({ op: 'search', value: null }), true);
});

test('a search with a word is a condition', () => {
    assert.strictEqual(isEmptyCondition({ op: 'search', value: 'example' }), false);
    assert.strictEqual(isEmptyCondition({ op: 'search', value: '- north 2' }), false);
});

test('other operators keep their rules: only no value is empty, and the valueless ops never are', () => {
    assert.strictEqual(isEmptyCondition({ op: 'contains', value: ' - ' }), false);
    assert.strictEqual(isEmptyCondition({ op: 'eq', value: 0 }), false);
    assert.strictEqual(isEmptyCondition({ op: 'eq', value: undefined }), true);
    assert.strictEqual(isEmptyCondition({ op: 'isNull' }), false);
});
