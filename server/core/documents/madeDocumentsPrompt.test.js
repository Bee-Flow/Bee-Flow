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

test('a workbook the chat built with create_spreadsheet is REBUILT for a structural or formatting change, never changed with document_write', () => {
    const text = madeDocumentsNote([{ id: 'w1', name: 'Q3 sales', kind: 'spreadsheet', tool: 'create_spreadsheet' }]);
    assert.match(text, /"Q3 sales" \(spreadsheet, documentId w1\): read it with document_read; to change it \(a new tab, a chart, a number format, formatting, a column\) build the WHOLE workbook again with create_spreadsheet under the SAME title with every sheet/);
    assert.match(text, /document_write is only for a small value change/);
    assert.match(text, /the later one is the current workbook/);
    assert.doesNotMatch(text, /change it with document_write \{/, 'the workbook is not steered to document_write');
});

test('a spreadsheet made another way, and a Word document, are changed in their Documents copy', () => {
    const text = madeDocumentsNote([
        { id: 's1', name: 'Budget', kind: 'spreadsheet', tool: 'create_document' },
        { id: 'p1', name: 'Plan', kind: 'page', tool: 'create_word_document' },
    ]);
    assert.match(text, /"Budget" \(spreadsheet, documentId s1\): .*change it with document_write \{ documentId, tab, cells, charts \}/);
    assert.match(text, /"Plan" \(page, documentId p1\): read it with document_read, change it with document_edit \{ slot: "body" \}/);
});
