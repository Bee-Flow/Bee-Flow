/**
 * A turn tells the model which documents this conversation made, with the
 * tools that change them, so a follow-up changes the same document.
 *
 * Run: cd server && node --test routes/ai/directChat/turnPhases.madeDocuments.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { noteMadeDocuments } = require('./turnPhases');
const { createDocumentScope } = require('../../../core/documents/aiDocumentScope');

const SHEET = 'aaaaaaaa-1111-4111-8111-111111111111';
const PAGE = 'bbbbbbbb-2222-4222-8222-222222222222';

/** @param {unknown[]} history */
function turnWith(history) {
    return { documentScope: createDocumentScope({ history: /** @type {any} */ (history) }), volatileMessage: { role: 'system', content: 'Now: today' } };
}

test('the documents the conversation made are listed in the volatile block, with how to change each', () => {
    const turn = turnWith([
        { role: 'user', content: 'maak een urenregistratie en een projectplan' },
        { role: 'assistant', content: 'klaar', toolHistory: [
            { name: 'create_spreadsheet', args: { title: 'Urenregistratie' }, document: { id: SHEET, name: 'Urenregistratie', kind: 'spreadsheet' } },
            { name: 'create_word_document', args: { title: 'Projectplan' }, document: { id: PAGE, name: 'Projectplan', kind: 'page' } },
        ] },
    ]);
    noteMadeDocuments(turn);
    const text = turn.volatileMessage.content;
    assert.match(text, /^Now: today\n\nDocuments this conversation made/);
    // A workbook the chat built is rebuilt for a structural change (its file has formatting the editor copy cannot hold).
    assert.match(text, new RegExp(`"Urenregistratie" \\(spreadsheet, documentId ${SHEET}\\): .*build the WHOLE workbook again with create_spreadsheet under the SAME title`));
    assert.doesNotMatch(text, /createTab: true/);
    assert.match(text, new RegExp(`"Projectplan" \\(page, documentId ${PAGE}\\): .*document_edit .*<span style="color`));
    assert.match(text, /do what its line says, on its documentId, instead of searching for it or building a file under another name/);
});

test('nothing made, nothing added', () => {
    const turn = turnWith([{ role: 'user', content: 'hoi' }, { role: 'assistant', content: 'hallo' }]);
    noteMadeDocuments(turn);
    assert.strictEqual(turn.volatileMessage.content, 'Now: today');
});
