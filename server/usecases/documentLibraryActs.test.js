'use strict';

/**
 * Deleting a document for good (documentDelete.mts), a Word or PDF file as a
 * page (documentImport.mts) and the document a person started and never touched
 * (untouchedDocument.mts): their rules, over fakes.
 *
 * Run: cd server && node --test usecases/documentLibraryActs.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { deleteDocumentForGood } = require('./documentDelete.mts');
const { importAsPage, pageNameOf, DOCX_MIME, PDF_MIME, UnreadableFileError } = require('./documentImport.mts');
const { findUntouched } = require('./untouchedDocument.mts');

function deleting(state, over = {}) {
    const calls = [];
    const deps = {
        store: { ownDocumentState: async () => state, removeArchivedDocument: async (id) => { calls.push(`remove ${id}`); return true; } },
        assertUnmanaged: async () => {},
        itemDeleted: async (kind, id) => { calls.push(`item ${kind} ${id}`); },
        dropSuggestions: async (id) => { calls.push(`suggestions ${id}`); },
        dropSheetTable: async (owner, table) => { calls.push(`table ${owner} ${table}`); },
        log: { info() {}, warn(text) { calls.push(`warn ${text}`); } },
        ...over,
    };
    return { calls, run: () => deleteDocumentForGood('d1', 'me', deps) };
}

test('an archived document goes, with its task links, comments, suggestions and cell tables', async () => {
    const d = deleting({ archived: true, sheetTables: ['t1', 't2'] });
    assert.equal(await d.run(), 'deleted');
    assert.deepEqual(d.calls, ['remove d1', 'item document d1', 'suggestions d1', 'table me t1', 'table me t2']);
});

test('a document that is not theirs, or not archived, is left alone', async () => {
    const other = deleting(null);
    assert.equal(await other.run(), 'not_found');
    const live = deleting({ archived: false, sheetTables: [] });
    assert.equal(await live.run(), 'not_archived');
    assert.deepEqual([...other.calls, ...live.calls], []);
});

test('a template a Solution stage manages is refused before anything is removed', async () => {
    const d = deleting({ archived: true, sheetTables: [] }, { assertUnmanaged: async () => { throw new Error('managed'); } });
    await assert.rejects(d.run(), /managed/);
    assert.deepEqual(d.calls, []);
});

test('a failure in what hangs off it does not undo the delete', async () => {
    const d = deleting({ archived: true, sheetTables: ['t1'] }, { itemDeleted: async () => { throw new Error('down'); } });
    assert.equal(await d.run(), 'deleted');
    assert.ok(d.calls.includes('table me t1'));
});

const importing = (text, maxBytes = 1000) => {
    const made = [];
    return { made, deps: { parse: async () => text, create: async (input) => { made.push(input); return { id: 'p1', name: input.name }; }, maxBytes } };
};
const file = (originalname, mimetype) => ({ buffer: Buffer.from('x'), mimetype, originalname });

test('a Word file becomes a private page with its layout, named after the file, in the folder', async () => {
    const { made, deps } = importing('<h1>Offer</h1><ul><li>One</li></ul>');
    const out = await importAsPage({ userId: 'me', folderId: 'f1', file: file('Offer 2027.docx', DOCX_MIME) }, deps);
    assert.equal(out.picturesLeftOut, false);
    assert.deepEqual(made, [{ userId: 'me', name: 'Offer 2027', docType: 'page', kind: 'document', visibility: 'private', bodyHtml: '<h1>Offer</h1><ul><li>One</li></ul>', folderId: 'f1' }]);
});

test('the text of a PDF becomes paragraphs, and what looks like markup in it stays text', async () => {
    const { made, deps } = importing('First line\nsecond line\n\nUse <b> here');
    await importAsPage({ userId: 'me', file: file('Report.pdf', PDF_MIME) }, deps);
    assert.equal(made[0].bodyHtml, '<p>First line<br>second line</p><p>Use &lt;b&gt; here</p>');
});

test('the name the person sees wins over the one in the upload header', async () => {
    const { made, deps } = importing('<p>x</p>');
    await importAsPage({ userId: 'me', name: 'Één.docx', file: file('Ã©n.docx', DOCX_MIME) }, deps);
    assert.equal(made[0].name, 'Één');
});

test('pictures that make the page too large are left out, and the answer says so', async () => {
    const { made, deps } = importing(`<p>Text</p><img src="data:image/png;base64,${'A'.repeat(2000)}">`);
    const out = await importAsPage({ userId: 'me', file: file('Photos.docx', DOCX_MIME) }, deps);
    assert.equal(out.picturesLeftOut, true);
    assert.equal(made[0].bodyHtml, '<p>Text</p>');
});

test('a file the parser could not read makes no page', async () => {
    for (const notice of ['[PDF: scan.pdf — no extractable text (may be image-based)]', '[Document: scan.pdf — failed to parse: time-out]', '  ']) {
        const { made, deps } = importing(notice);
        await assert.rejects(importAsPage({ userId: 'me', file: file('scan.pdf', PDF_MIME) }, deps), UnreadableFileError);
        assert.deepEqual(made, []);
    }
});

test('the page is named after the file without its extension', () => {
    assert.equal(pageNameOf('Plan v1.2.docx'), 'Plan v1.2');
    assert.equal(pageNameOf('.docx'), '.docx');
});

const place = { userId: 'me', name: 'Untitled page', projectId: null };
const finding = (docs, cells = {}) => ({
    store: { untouchedIds: async () => docs.map((d) => d.id), getDocument: async (id) => docs.find((d) => d.id === id) || null },
    cells: { readSheet: async (_owner, table) => { if (cells[table] === undefined) throw new Error('gone'); return { cells: cells[table] }; } },
    tabsOf: (doc) => [{ datatableId: `t-${doc.id}` }],
});

test('the newest untouched document is offered again; a nameless start never is', async () => {
    const deps = finding([{ id: 'a', userId: 'me', docType: 'page' }, { id: 'b', userId: 'me', docType: 'page' }]);
    assert.equal((await findUntouched(place, 'page', deps)).id, 'a');
    assert.equal(await findUntouched({ ...place, name: '  ' }, 'page', deps), null);
});

test('a spreadsheet with anything in a cell, or whose cells cannot be read, is not untouched', async () => {
    const sheet = (id) => ({ id, userId: 'me', docType: 'spreadsheet' });
    assert.equal((await findUntouched(place, 'spreadsheet', finding([sheet('a'), sheet('b')], { 't-a': { A1: 'x' }, 't-b': { A1: '' } }))).id, 'b');
    assert.equal(await findUntouched(place, 'spreadsheet', finding([sheet('gone')])), null);
});
