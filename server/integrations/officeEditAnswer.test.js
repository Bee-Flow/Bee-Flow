/**
 * integrations/officeEditAnswer.mts: the one answer shape office_edit gives the model for every
 * format; an operation that touched many objects lists the first MODEL_REFS refs and counts the rest.
 *
 * Run: cd server && node --test integrations/officeEditAnswer.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { editAnswer, MODEL_REFS } = require('./officeEditAnswer.mts');

const outcome = (refs) => ({
    ok: true, bytes: null, format: 'docx', warnings: ['Note.'], notChanged: [], after: [], issues: [], changed: refs,
    applied: [{ i: 1, op: 'set_properties', summary: 'Added title.' }, { i: 2, op: 'format_runs', summary: 'Bold.', refs }],
});

test('many refs: the first ones and a count; the client still gets them all', () => {
    const refs = Array.from({ length: 40 }, (_, n) => `p:${n}`);
    const answer = editAnswer(outcome(refs));
    assert.deepEqual(answer.model.applied[0], { i: 1, op: 'set_properties', summary: 'Added title.' });
    assert.deepEqual(answer.model.applied[1], { i: 2, op: 'format_runs', refs: refs.slice(0, MODEL_REFS), moreRefs: 40 - MODEL_REFS, summary: 'Bold.' });
    assert.equal(answer.changed.length, 40);
    assert.deepEqual(answer.model.warnings, [{ kind: 'note', detail: 'Note.' }]);
    assert.ok(!('after' in answer.model));
});

test('few refs: as they are', () => {
    const answer = editAnswer(outcome(['Data!B2:D9', 'Data']));
    assert.deepEqual(answer.model.applied[1].refs, ['Data!B2:D9', 'Data']);
    assert.ok(!('moreRefs' in answer.model.applied[1]));
});
