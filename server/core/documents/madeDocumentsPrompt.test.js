'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { madeDocumentsNote } = require('./madeDocumentsPrompt.mts');

const doc = (n, kind = 'page') => ({ id: `id-${n}`, name: `Doc ${n}`, kind });

test('no documents, no block', () => {
    assert.strictEqual(madeDocumentsNote([]), '');
});

test('the newest documents are listed when there are more than the cap; 0 lists all', () => {
    const made = [doc(1), doc(2), doc(3)];
    const capped = madeDocumentsNote(made, 2);
    assert.ok(!capped.includes('Doc 1') && capped.includes('Doc 2') && capped.includes('Doc 3'));
    assert.ok(madeDocumentsNote(made, 0).includes('Doc 1'));
});

test('each kind says which tool changes it, and a name cannot break out of its quotes', () => {
    const text = madeDocumentsNote([doc(1, 'presentation'), doc(2, 'invoice'), { id: 'x', name: 'Say "hi"', kind: 'spreadsheet' }]);
    assert.match(text, /"Doc 1" \(presentation, documentId id-1\): read its slide outline/);
    assert.match(text, /"Doc 2" \(invoice, documentId id-2\): .*slot: "css"/);
    assert.match(text, /"Say 'hi'" \(spreadsheet/);
});
