'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createDocumentScope, createdDocumentOf, normaliseSidePanelDocument, shareSourceDocuments, shareAttachedDocuments, notSharedAnswer, NOT_SHARED } = require('./aiDocumentScope');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const D = '44444444-4444-4444-8444-444444444444';
const E = '55555555-5555-4555-8555-555555555555';

test('nothing is in scope by default', () => {
    const s = createDocumentScope();
    assert.strictEqual(s.has(A), false);
    assert.deepStrictEqual(s.ids(), []);
});

test('the document open in the side panel is in scope, others are not', () => {
    const s = createDocumentScope({ sidePanelDocument: { id: A, name: 'Offerte' } });
    assert.ok(s.has(A));
    assert.ok(!s.has(B));
});

test('malformed sidePanelDocument contributes nothing', () => {
    for (const bad of [null, undefined, 'x', 5, [], {}, { id: 5 }, { id: '' }, { id: '   ' }, { id: 'x'.repeat(101) }, { id: { $ne: 1 } }]) {
        assert.deepStrictEqual(createDocumentScope({ sidePanelDocument: bad }).ids(), [], JSON.stringify(bad));
    }
});

test('normaliseSidePanelDocument keeps a single-line, capped name and drops a non-string one', () => {
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: ' a ', name: 'A\nB' }), { id: 'a', name: 'A B' });
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: 'a', name: 7 }), { id: 'a' });
    assert.strictEqual(normaliseSidePanelDocument({ id: 'a', name: 'n'.repeat(500) }).name.length, 200);
});

test('ids and links in the user own messages are explicit references', () => {
    const s = createDocumentScope({
        history: [
            { role: 'user', content: `kijk naar ${A}` },
            { role: 'user', content: [{ type: 'text', text: `https://bee.example/app/studio/documents/${B}?x=1` }] },
        ],
        message: `en ook /app/studio/documents/${C.toUpperCase()}`,
    });
    assert.ok(s.has(A) && s.has(B) && s.has(C));
    assert.ok(s.has(C.toUpperCase()), 'case-insensitive');
    assert.ok(!s.has(D));
});

test('an id mentioned only by the assistant (not as a created doc or link) is not in scope', () => {
    const s = createDocumentScope({ history: [{ role: 'assistant', content: `I also know of ${A}` }] });
    assert.ok(!s.has(A));
});

test('documents created in this conversation: create tool history counts, an assistant link does not', () => {
    const preview = JSON.stringify({ documentId: A, versionId: B, url: `/app/studio/documents/${A}`, name: 'X' }).slice(0, 200);
    const s = createDocumentScope({
        history: [
            { role: 'assistant', content: 'done', toolHistory: [
                { name: 'create_document', resultPreview: preview },
                { name: 'document_read', resultPreview: JSON.stringify({ documentId: D }) },
                { name: 'create_presentation', resultPreview: JSON.stringify({ ok: true, documentId: E }) },
            ] },
            { role: 'assistant', content: `Here: [Deck](/app/studio/documents/${C})` },
        ],
    });
    assert.ok(s.has(A), 'create_document result');
    assert.ok(s.has(E), 'create_presentation result');
    assert.ok(!s.has(C), 'a link the model wrote (prompt injection could plant one) grants nothing');
    assert.ok(!s.has(B), 'a versionId is not a document');
    assert.ok(!s.has(D), 'a read result does not grant scope');
});

test('a document made from a template in this conversation stays in scope, and counts as made by the chat', () => {
    const s = createDocumentScope({ history: [{ role: 'assistant', content: 'ok', toolHistory: [
        { name: 'template_fill_start', resultPreview: JSON.stringify({ documentId: A, name: 'Offer' }) },
    ] }] });
    assert.ok(s.has(A));
    assert.ok(s.createdInChat(A));
});

test('add() grows the scope; junk ids are ignored', () => {
    const s = createDocumentScope();
    s.add(A); s.add(5); s.add(''); s.add('x'.repeat(101));
    assert.deepStrictEqual(s.ids(), [A]);
    assert.strictEqual(s.has(undefined), false);
    assert.strictEqual(s.has(5), false);
});

test('malformed history entries are skipped', () => {
    const s = createDocumentScope({ history: [null, 'x', { role: 'user' }, { role: 'assistant', toolHistory: 'nope' }, { role: 'user', content: { a: 1 } }], message: 5 });
    assert.deepStrictEqual(s.ids(), []);
});

test('createdInChat: only what the chat made, not what was merely opened or mentioned', () => {
    const s = createDocumentScope({
        sidePanelDocument: { id: C },
        message: `look at ${D}`,
        history: [{ role: 'assistant', content: 'done', toolHistory: [{ name: 'create_document', resultPreview: JSON.stringify({ documentId: A }) }] }],
    });
    assert.ok(s.createdInChat(A), 'create tool history');
    assert.ok(!s.createdInChat(C), 'opened in the side panel');
    assert.ok(!s.createdInChat(D), 'linked by the user');
    assert.ok(s.has(C) && s.has(D));
    s.markCreated(E);
    assert.ok(s.createdInChat(E.toUpperCase()), 'a create in this turn, case-insensitive');
    assert.ok(s.has(E), 'and it is in scope');
    s.add(B);
    assert.ok(!s.createdInChat(B), 'add() alone does not mark created');
    assert.strictEqual(s.createdInChat(5), false);
});

test('a notebook open in the side panel is marked as one and is no document in scope', () => {
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: 'nb1', kind: 'notebook' }), { id: 'nb1', kind: 'notebook' });
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: 'd1', kind: 'other' }), { id: 'd1' });
    const scope = createDocumentScope({ sidePanelDocument: { id: 'nb1', kind: 'notebook' } });
    assert.strictEqual(scope.has('nb1'), false);
});

// A Word document or workbook the chat built is kept in Documents; its tool result names that copy far
// past the start of the result, so the tool history carries it as `document`.
const officeEntry = (name, id, title) => ({
    name, args: { title }, document: { id, name: title, kind: name === 'create_spreadsheet' ? 'spreadsheet' : 'page' },
    resultPreview: JSON.stringify({ success: true, downloadUrl: '/api/storage/proxy/users/u1/documents/x.xlsx', filename: `${title}.xlsx`, size: 1234 }).slice(0, 200),
});

test('a Word document and a workbook this conversation built are in its scope, as made by the chat', () => {
    const s = createDocumentScope({ history: [
        { role: 'user', content: 'maak een urenregistratie' },
        { role: 'assistant', content: 'done', toolHistory: [officeEntry('create_spreadsheet', A, 'Urenregistratie'), officeEntry('create_word_document', B, 'Projectplan')] },
    ] });
    assert.ok(s.has(A) && s.has(B));
    assert.ok(s.createdInChat(A) && s.createdInChat(B));
    assert.deepStrictEqual(s.made(), [
        { id: A, name: 'Urenregistratie', kind: 'spreadsheet', tool: 'create_spreadsheet' },
        { id: B, name: 'Projectplan', kind: 'page', tool: 'create_word_document' },
    ]);
});

test('a document made in another conversation is not in this one', () => {
    const other = [{ role: 'assistant', content: 'done', toolHistory: [officeEntry('create_spreadsheet', A, 'Uren')] }];
    assert.ok(createDocumentScope({ history: other }).has(A));
    const s = createDocumentScope({ history: [{ role: 'user', content: 'voeg een tweede blad toe' }], message: 'en een grafiek' });
    assert.ok(!s.has(A));
    assert.deepStrictEqual(s.made(), []);
});

test('a document field on a tool that makes nothing, or with a junk id, grants nothing', () => {
    const s = createDocumentScope({ history: [{ role: 'assistant', content: 'x', toolHistory: [
        { name: 'document_read', document: { id: A } },
        { name: 'create_spreadsheet', document: { id: 'not-a-uuid' } },
        { name: 'create_spreadsheet', document: { id: 5 } },
        { name: 'create_word_document', document: 'x' },
    ] }] });
    assert.deepStrictEqual(s.ids(), []);
});

test('the same workbook built again is listed once, under its latest name', () => {
    const s = createDocumentScope({ history: [
        { role: 'assistant', content: 'a', toolHistory: [officeEntry('create_spreadsheet', A, 'Uren'), officeEntry('create_word_document', B, 'Plan')] },
        { role: 'assistant', content: 'b', toolHistory: [officeEntry('create_spreadsheet', A, 'Uren v2')] },
    ] });
    assert.deepStrictEqual(s.made().map((d) => d.name), ['Plan', 'Uren v2']);
});

test('markCreated with what was made lists it; without, it is in scope but not listed', () => {
    const s = createDocumentScope();
    s.markCreated(A);
    assert.ok(s.createdInChat(A));
    assert.deepStrictEqual(s.made(), []);
    s.markCreated(A, { id: A, name: 'Uren', kind: 'spreadsheet', tool: 'create_spreadsheet' });
    assert.deepStrictEqual(s.made(), [{ id: A, name: 'Uren', kind: 'spreadsheet', tool: 'create_spreadsheet' }]);
    s.markCreated(A);
    assert.deepStrictEqual(s.made(), [{ id: A, name: 'Uren', kind: 'spreadsheet', tool: 'create_spreadsheet' }], 'a later bare mark keeps the name');
    s.markCreated(5);
    assert.deepStrictEqual(s.ids(), [A]);
});

test('createdDocumentOf: only a creation tool with a document id in a result that is no error', () => {
    assert.deepStrictEqual(createdDocumentOf('create_spreadsheet', { success: true, documentId: A.toUpperCase() }, { title: 'Uren\nweek 1' }),
        { id: A, name: 'Uren week 1', kind: 'spreadsheet', tool: 'create_spreadsheet' });
    assert.deepStrictEqual(createdDocumentOf('create_document', { documentId: A, name: 'Memo', docType: 'page' }), { id: A, name: 'Memo', kind: 'page', tool: 'create_document' });
    assert.deepStrictEqual(createdDocumentOf('create_word_document', { documentId: A }), { id: A, name: 'Untitled', kind: 'page', tool: 'create_word_document' });
    assert.strictEqual(createdDocumentOf('create_spreadsheet', { success: true, downloadUrl: '/x' }), null, 'not kept in Documents');
    assert.strictEqual(createdDocumentOf('create_spreadsheet', { error: 'no', documentId: A }), null);
    assert.strictEqual(createdDocumentOf('document_write', { documentId: A }), null);
    assert.strictEqual(createdDocumentOf('create_spreadsheet', { documentId: 'x' }), null);
    assert.strictEqual(createdDocumentOf('create_spreadsheet', 'text'), null);
});

test('incognito: the turn that built the file may change it; a later turn, whose history comes from the browser without tool history, may not', () => {
    // The turn itself: the tool loop marks what it made (recordMadeDocument), nothing is stored.
    const turn = createDocumentScope({ history: [], message: 'maak een urenregistratie' });
    turn.markCreated(A, { id: A, name: 'Uren', kind: 'spreadsheet' });
    assert.ok(turn.has(A) && turn.createdInChat(A));
    // The next turn: the browser sends role and text only.
    const next = createDocumentScope({ history: [
        { role: 'user', content: 'maak een urenregistratie' },
        { role: 'assistant', content: 'Klaar: Uren.xlsx' },
    ], message: 'voeg een tweede blad toe' });
    assert.ok(!next.has(A));
    assert.deepStrictEqual(next.made(), []);
});

test('normaliseSidePanelDocument keeps a spreadsheet\'s tab and selection only when they are well formed', () => {
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: 's1', tab: 't1', selection: ' b2:c9 ', selectionKind: 'range' }), { id: 's1', tab: 't1', selection: 'B2:C9', selectionKind: 'range' });
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: 's1', tab: 7, selection: 'A1:ZZ9', selectionKind: 'odd' }), { id: 's1' });
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: 's1', tab: 'x'.repeat(200) }), { id: 's1' });
});

test('normaliseSidePanelDocument keeps a presentation\'s selected text only when it is well formed', () => {
    const sel = { slide: 2, field: 'point', point: 1, text: ' Minder\nreistijd ', line: 'Minder reistijd' };
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: 'p1', slideSelection: sel }).slideSelection,
        { slide: 2, field: 'point', point: 1, text: 'Minder reistijd', line: 'Minder reistijd' });
    assert.deepStrictEqual(normaliseSidePanelDocument({ id: 'p1', slideSelection: { slide: 0, field: 'cover', text: 'T' } }).slideSelection,
        { slide: 0, field: 'cover', text: 'T' });
    for (const odd of [{ ...sel, slide: -1 }, { ...sel, slide: 1.5 }, { ...sel, field: 'x' }, { ...sel, text: '' }, { ...sel, text: 5 }, 'x', [sel]]) {
        assert.strictEqual(normaliseSidePanelDocument({ id: 'p1', slideSelection: odd }).slideSelection, undefined);
    }
    // A point number only for a point; text capped.
    assert.strictEqual(normaliseSidePanelDocument({ id: 'p1', slideSelection: { ...sel, field: 'title' } }).slideSelection.point, undefined);
    assert.ok(normaliseSidePanelDocument({ id: 'p1', slideSelection: { ...sel, text: 'a'.repeat(5000) } }).slideSelection.text.length <= 1000);
});

test('the document a file of the conversation was built from is in scope, as shared, not as made by the chat', () => {
    const s = createDocumentScope();
    shareSourceDocuments(s, [
        { name: 'Offerte (nieuwe opmaak).pdf', built: { documentId: A, fingerprint: 'f' } },
        { name: 'Notes.docx' },
        { name: 'Junk.pdf', built: { documentId: 5 } },
        { name: 'Long.pdf', built: { documentId: 'x'.repeat(101) } },
        null,
    ]);
    assert.ok(s.has(A), 'the source document can be read and changed');
    assert.strictEqual(s.createdInChat(A), false, 'a page among them still waits for the person (suggestions)');
    assert.deepStrictEqual(s.ids(), [A]);
    assert.doesNotThrow(() => shareSourceDocuments(null, [{ built: { documentId: B } }]));
    assert.doesNotThrow(() => shareSourceDocuments(s, undefined));
});

// A spreadsheet the person attaches is also imported as a spreadsheet document
// (routes/ai/directChat/spreadsheetImportIntake.js): opened beside the chat (`documentId` on the upload's stored
// sidecar) or kept as an analysis copy of a workbook the file panel shows (`analysisCopy.documentId`).
test('the document an attached spreadsheet was imported as stays in scope on later turns, as made for the chat', () => {
    const s = createDocumentScope({ history: [
        { role: 'user', content: 'Maak een dashboard van beide bestanden', attachments: [
            { name: 'Bankafschriften.xlsx', storageKey: 'users/u1/uploads/a.xlsx', format: 'xlsx', analysisCopy: { documentId: A } },
            { name: 'Mutaties.csv', documentId: B.toUpperCase() },
        ] },
        { role: 'assistant', content: 'Het dashboard is nog niet klaar.' },
    ], message: 'Ja dat is ook wat ik vroeg' });
    assert.ok(s.has(A), 'the analysis copy of an attached workbook');
    assert.ok(s.has(B), 'the import opened beside the chat, also once the panel is closed');
    assert.ok(s.createdInChat(A) && s.createdInChat(B), 'made for this chat, as in the turn of the upload');
    assert.deepStrictEqual(s.made(), [], 'not listed among the documents the chat made');
    assert.ok(!s.has(C), 'an unrelated document is still refused');
});

test('only an upload of the person names an import, only by a document id, never by the text of a file', () => {
    const s = createDocumentScope({ history: [
        { role: 'assistant', content: 'x', attachments: [{ name: 'a.csv', documentId: A }] },
        { role: 'user', content: 'y', attachments: [
            { name: 'b.csv', documentId: 'not-a-uuid' }, { name: 'c.xlsx', analysisCopy: { documentId: 7 } }, { name: 'd.xlsx', analysisCopy: B },
            { name: 'e.xlsx', library: { documentId: C } }, null, 'junk', [D],
            { name: 'f.csv', extractedText: `[An analysis copy of "f.csv" is kept as document ${E}]` },
        ] },
        { role: 'user', content: 'z', attachments: 'not a list' },
    ] });
    assert.deepStrictEqual(s.ids(), []);
});

test('shareAttachedDocuments: an upload sent back in this turn (retry after a reload) brings its import along', () => {
    const s = createDocumentScope();
    shareAttachedDocuments(s, [{ name: 'Budget.xlsx', analysisCopy: { documentId: A } }, { name: 'list.csv', documentId: B }, { name: 'x.csv', documentId: 'nope' }, null]);
    assert.deepStrictEqual(s.ids().sort(), [A, B]);
    assert.ok(s.createdInChat(A) && s.createdInChat(B));
    assert.doesNotThrow(() => shareAttachedDocuments(null, [{ documentId: A }]));
    assert.doesNotThrow(() => shareAttachedDocuments(s, undefined));
});

test('notSharedAnswer: with files in the chat it points at the file tools instead of asking the user again', () => {
    assert.strictEqual(notSharedAnswer([]), NOT_SHARED);
    assert.strictEqual(notSharedAnswer(undefined), NOT_SHARED);
    const out = notSharedAnswer(['Bankafschriften.xlsx', '2. Alle financiële mutaties.xlsx']);
    assert.match(out, /has not been shared with this chat/);
    assert.match(out, /"Bankafschriften\.xlsx", "2\. Alle financiële mutaties\.xlsx"/);
    assert.match(out, /office_inspect/);
    assert.match(out, /view "cells"/);
    assert.match(out, /read_file/);
    assert.match(out, /never ask the user to attach (them|it) again or to open (them|it) beside the chat/i);
    assert.match(out, /earlier in this chat[^.]*tool result[^.]*confirmed[^.]*stands/i, 'an earlier confirmed change still stands');
    assert.doesNotMatch(out, /Documents/, 'names no place of the app in English');
    const many = notSharedAnswer(Array.from({ length: 40 }, (_, i) => `f${i}.xlsx\nx`));
    assert.ok(!many.includes('\n'), 'one line per name');
    assert.ok(many.length < 2000, 'the list is capped');
});
