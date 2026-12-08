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

test('a file the chat built is changed with office_edit on its name, never rebuilt or changed in the editor copy', () => {
    const text = madeDocumentsNote([{ id: 'w1', name: 'Q3 sales', kind: 'spreadsheet', tool: 'create_spreadsheet' }, { id: 'p1', name: 'Plan', kind: 'page', tool: 'create_word_document' }]);
    assert.match(text, /"Q3 sales" \(spreadsheet, documentId w1\): its file is a file of this chat: change it with office_edit on its name/);
    assert.match(text, /"Plan" \(page, documentId p1\): its file is a file of this chat/);
    assert.doesNotMatch(text, /build the WHOLE workbook/);
    assert.doesNotMatch(text, /change it with document_write \{/, 'the workbook is not steered to document_write');
});

test('a chart in a built workbook is office_edit add_chart, never a rebuild under the same name', () => {
    const text = madeDocumentsNote([{ id: 'w1', name: 'Q3 sales', kind: 'spreadsheet', tool: 'create_spreadsheet' }, { id: 'p1', name: 'Plan', kind: 'page', tool: 'create_word_document' }]);
    const workbook = text.split('\n').find((l) => l.includes('"Q3 sales"')) || '';
    assert.match(workbook, /a chart in it is office_edit operation add_chart/);
    assert.doesNotMatch(workbook, /create_spreadsheet again|under the same name/);
    const word = text.split('\n').find((l) => l.includes('"Plan"')) || '';
    assert.doesNotMatch(word, /chart/, 'only the workbook line');
});

test('a spreadsheet made another way is changed in its Documents copy, a built Word file with office_edit', () => {
    const text = madeDocumentsNote([
        { id: 's1', name: 'Budget', kind: 'spreadsheet', tool: 'create_document' },
        { id: 'p1', name: 'Plan', kind: 'page', tool: 'create_word_document' },
    ]);
    assert.match(text, /"Budget" \(spreadsheet, documentId s1\): .*change it with document_write \{ documentId, tab, cells, charts \}/);
    assert.match(text, /"Plan" \(page, documentId p1\): its file is a file of this chat: change it with office_edit on its name/);
});
