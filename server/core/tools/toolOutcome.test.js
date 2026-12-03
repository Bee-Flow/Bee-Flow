// @typecheck
/**
 * toolFailed (./toolOutcome.mts): whether a tool's answer says it did not work, as the stored step row
 * keeps it (`failed: true`). The chat reads the same verdict live and after a reload.
 *
 * Run: cd server && node --test core/tools/toolOutcome.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { toolFailed, failedMark, steered, steerOf } = require('./toolOutcome.mts');

test('an error object is a failure, whatever the message holds', () => {
    assert.strictEqual(toolFailed({ error: 'Say which file: this conversation has "a.docx" and "b.docx".' }), true);
    assert.strictEqual(toolFailed({ error: 'Operations 1 and 4 both change <w:color>', stored: false }), true);
});

test('ok:false is a failure, a result without an error is not', () => {
    assert.strictEqual(toolFailed({ ok: false, reason: 'no' }), true);
    assert.strictEqual(toolFailed({ ok: true, version: 2 }), false);
    assert.strictEqual(toolFailed({ results: [] }), false);
    assert.strictEqual(toolFailed({ error: '' }), false);
});

test('a search that found nothing is an answer', () => {
    assert.strictEqual(toolFailed({ error: 'Search returned 0 results for x', noResults: true }), false);
    assert.strictEqual(toolFailed({ error: 'search returned 0 results' }), false);
    assert.strictEqual(toolFailed({ noResults: true }), false);
});

test('a guard refusal and an error string are failures', () => {
    assert.strictEqual(toolFailed('[Tool blocked — PII guard unavailable]'), true);
    assert.strictEqual(toolFailed('[Tool input blocked: x]'), true);
    assert.strictEqual(toolFailed('Error: boom'), true);
    assert.strictEqual(toolFailed('{"error":"nope","x":1}'), true);
    assert.strictEqual(toolFailed('plain text answer'), false);
    assert.strictEqual(toolFailed(null), false);
    assert.strictEqual(toolFailed(undefined), false);
});

test('a refusal that steers the model to the right way is no failed step: the row keeps its kind instead', () => {
    const refusal = steered({ error: 'This is the person\'s own file "Brief.docx": change it with office_edit.' }, 'own_file');
    assert.deepStrictEqual(refusal, { error: 'This is the person\'s own file "Brief.docx": change it with office_edit.', steer: 'own_file' });
    assert.strictEqual(steerOf(refusal), 'own_file');
    assert.deepStrictEqual(failedMark(refusal), { steered: 'own_file' });
    assert.deepStrictEqual(failedMark({ error: 'boom' }), { failed: true });
    assert.deepStrictEqual(failedMark({ ok: true }), {});
    assert.strictEqual(steerOf({ error: 'x', steer: 'made up' }), null);
    assert.strictEqual(steerOf('{"error":"x","steer":"cap"}'), null);
});

