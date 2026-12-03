/**
 * GET /api/studio-documents/:id/chat-file (routes/studioDocuments/chatFile.mts): the Download of a chat file card.
 * DB-free: the store, the exporters and the storage are fakes handed to the router factory; the request goes
 * through express. Organisation isolation against the real store: tenantIsolation.matrix.test.js.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { Readable } = require('node:stream');

const { makeChatFileRouter, ownStorageKey, downloadName } = require('./chatFile.mts');

const BUILT = 'users/alice/documents/1_ab_Q3-sales.xlsx';
const DOCS = {
    sheet: { id: 'sheet', userId: 'alice', name: 'Q3 sales', docType: 'spreadsheet', version: 'v1' },
    page: { id: 'page', userId: 'alice', name: 'Plan', docType: 'page', bodyHtml: '<p>x</p>', version: 'v1' },
    deck: { id: 'deck', userId: 'alice', name: 'Pitch', docType: 'presentation', bodyHtml: '# Pitch', version: 'v1' },
    emptyDeck: { id: 'emptyDeck', userId: 'alice', name: 'Pitch', docType: 'presentation', bodyHtml: '', version: 'v1' },
    letter: { id: 'letter', userId: 'alice', name: 'Letter', docType: 'letter', bodyHtml: '<p>x</p>', version: 'v1' },
};

/** What the fakes were asked, and what they fail with. */
function world() {
    const w = { exported: [], failWith: null, now: { sheet: 'v1', page: 'v1', deck: 'v1', letter: 'v1' } };
    const file = (tag) => async () => {
        if (w.failWith) throw new Error(w.failWith);
        w.exported.push(tag);
        return { buffer: Buffer.from(`export-${tag}`), contentType: `application/x-${tag}` };
    };
    w.deps = {
        store: () => ({ getDocument: async (id, userId) => (DOCS[id]?.userId === userId ? { ...DOCS[id], version: w.now[id] || 'v1' } : null) }),
        requireAuth: (req, _res, next) => { req.session = { user: { id: w.user || 'alice', organizationId: null } }; next(); },
        fingerprint: async (doc) => `fp-${doc.id}-${doc.version}`,
        renderPage: file('page'), renderWorkbook: file('workbook'), renderPresentation: file('deck'), renderPdf: file('pdf'),
        storage: {
            isAvailable: () => true,
            streamFile: async (key) => (key === BUILT || key.endsWith('.pptx') || key.endsWith('.docx') || key.endsWith('.pdf')
                ? { stream: Readable.from([Buffer.from('stored-file')]), contentType: 'application/x-stored', contentLength: 11 }
                : Promise.reject(Object.assign(new Error('no'), { name: 'NoSuchKey' }))),
        },
    };
    return w;
}

async function get(w, id, query) {
    const app = express();
    app.use('/api/studio-documents', makeChatFileRouter(w.deps));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ code: err.code }));
    const server = app.listen(0);
    try {
        const qs = new URLSearchParams(query).toString();
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/studio-documents/${id}/chat-file?${qs}`);
        return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), text: await res.text() };
    } finally { server.close(); }
}

test('a workbook as built: the stored file, with its formatting, under the name on the card', async () => {
    const w = world();
    const res = await get(w, 'sheet', { file: BUILT, built: 'fp-sheet-v1', name: 'Q3-sales.xlsx' });
    assert.deepStrictEqual([res.status, res.text, w.exported], [200, 'stored-file', []]);
    assert.match(res.disposition, /filename="Q3-sales\.xlsx"/);
});

test('a workbook the document of which changed since: the export of the document as it is now, under the name on the card', async () => {
    const w = world();
    w.now.sheet = 'v2';
    const res = await get(w, 'sheet', { file: BUILT, built: 'fp-sheet-v1', name: 'Q3-sales.xlsx' });
    assert.deepStrictEqual([res.status, res.text, w.exported], [200, 'export-workbook', ['workbook']]);
    assert.match(res.disposition, /filename="Q3-sales\.xlsx"/);
    assert.strictEqual(res.type, 'application/x-workbook');
});

test('a page and a deck: the export once they changed; a card saved before fingerprints always gets the export', async () => {
    const w = world();
    w.now.page = 'v2';
    assert.strictEqual((await get(w, 'page', { file: 'users/alice/documents/1_Plan.docx', built: 'fp-page-v1', name: 'Plan.docx' })).text, 'export-page');
    w.now.deck = 'v1';
    assert.strictEqual((await get(w, 'deck', { file: 'users/alice/presentations/1_Pitch.pptx', built: 'fp-deck-v1', name: 'Pitch.pptx' })).text, 'stored-file', 'a deck as built');
    const old = await get(w, 'deck', { file: 'users/alice/presentations/1_Pitch.pptx', name: 'Pitch.pptx' });
    assert.deepStrictEqual([old.text, old.disposition.includes('Pitch.pptx')], ['export-deck', true]);
});

test('the document is gone or is not theirs: the stored file; without a file of their own, not found', async () => {
    const w = world();
    const gone = await get(w, 'deleted', { file: BUILT, built: 'fp-x', name: 'Q3-sales.xlsx' });
    assert.deepStrictEqual([gone.status, gone.text], [200, 'stored-file']);
    w.user = 'mallory';
    assert.deepStrictEqual((await get(w, 'sheet', { name: 'x.xlsx' })).status, 404, 'nothing of alice');
    const theirs = await get(w, 'sheet', { file: BUILT, built: 'fp-sheet-v1', name: 'x.xlsx' });
    assert.strictEqual(theirs.status, 404, 'alice\'s stored file is not served to mallory');
    assert.deepStrictEqual(w.exported, []);
});

test('an export that fails, or a document without an export: the stored file', async () => {
    const w = world();
    w.failWith = 'renderer down';
    const failed = await get(w, 'page', { file: 'users/alice/documents/1_Plan.docx', name: 'Plan.docx' });
    assert.deepStrictEqual([failed.status, failed.text], [200, 'stored-file']);
    w.failWith = null;
    assert.strictEqual((await get(w, 'letter', { file: 'users/alice/documents/1_Plan.docx', name: 'Plan.docx' })).text, 'stored-file');
    assert.strictEqual((await get(w, 'emptyDeck', { file: 'users/alice/presentations/1_Pitch.pptx', name: 'Pitch.pptx' })).text, 'stored-file');
    assert.strictEqual((await get(w, 'letter', {})).status, 404);
});

test('the stored file is only served from the caller\'s own storage prefix', () => {
    assert.strictEqual(ownStorageKey('users/alice/documents/a.docx', 'alice'), 'users/alice/documents/a.docx');
    for (const key of ['users/bob/documents/a.docx', 'shared/a.docx', 'users/alice/../bob/a.docx', '/users/alice/a.docx', 'users/alice//a.docx', 'users\\alice\\a.docx', ['users/alice/a.docx'], undefined, '']) {
        assert.strictEqual(ownStorageKey(key, 'alice'), '', JSON.stringify(key));
    }
});

test('the name on the card becomes a safe download name with the right extension', () => {
    assert.strictEqual(downloadName('Q3-sales.xlsx', 'xlsx', 'x'), 'Q3-sales.xlsx');
    assert.strictEqual(downloadName('../../etc/passwd', 'docx', 'x'), '.. .. etc passwd.docx');
    assert.strictEqual(downloadName('Plan.pdf', 'docx', 'x'), 'Plan.docx');
    assert.strictEqual(downloadName(undefined, 'pptx', 'Pitch'), 'Pitch.pptx');
    assert.strictEqual(downloadName('a\r\nb"c.xlsx', 'xlsx', 'x'), 'a b"c.xlsx');
});

test('a PDF card: the PDF as built, a fresh PDF once the document changed, never to a member of another organisation', async () => {
    const w = world();
    const pdf = 'users/alice/documents/1_ab_Offerte.pdf';
    const built = await get(w, 'letter', { file: pdf, built: 'fp-letter-v1', name: 'Offerte.pdf' });
    assert.deepStrictEqual([built.status, built.text, w.exported], [200, 'stored-file', []]);
    w.now.letter = 'v2';
    const fresh = await get(w, 'letter', { file: pdf, built: 'fp-letter-v1', name: 'Offerte.pdf' });
    assert.deepStrictEqual([fresh.status, fresh.text, fresh.type, w.exported], [200, 'export-pdf', 'application/x-pdf', ['pdf']]);
    assert.match(fresh.disposition, /filename="Offerte\.pdf"/);
    assert.strictEqual((await get(w, 'page', { file: 'users/alice/documents/1_Plan.pdf', name: 'Plan.pdf' })).text, 'export-pdf', 'a page as PDF');
    w.exported = [];
    w.user = 'mallory';
    for (const query of [{ file: pdf, built: 'fp-letter-v2', name: 'Offerte.pdf' }, { file: pdf, name: 'Offerte.pdf' }]) {
        const theirs = await get(w, 'letter', query);
        assert.strictEqual(theirs.status, 404, 'another organisation\'s PDF is not found');
    }
    assert.deepStrictEqual(w.exported, [], 'nothing of alice is rendered for mallory');
});
