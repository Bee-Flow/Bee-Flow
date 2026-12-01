/**
 * GET /api/studio-documents/:id/docx (routes/studioDocuments/wordFile.mts): a
 * page as a Word file. DB-free: the store is a fake handed to the router
 * factory, the Word file is really built, the request goes through express.
 * Organisation isolation against the real store: tenantIsolation.matrix.test.js.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { makeWordFileRouter } = require('./wordFile.mts');

const DOCS = {
    page: { id: 'page', userId: 'alice', name: 'Kick-off notes', docType: 'page', bodyHtml: '<h1>Plan</h1><p>We start on Monday.</p>', css: '' },
    empty: { id: 'empty', userId: 'alice', name: 'Empty', docType: 'page', bodyHtml: '', css: '' },
    quote: { id: 'quote', userId: 'alice', name: 'Quote', docType: 'quote', bodyHtml: '<h1>Quote</h1>', css: 'h1 {}' },
};

async function get(id, user = 'alice') {
    const app = express();
    app.use('/api/studio-documents', makeWordFileRouter({
        store: () => ({ getDocument: async (docId, userId) => (DOCS[docId]?.userId === userId ? DOCS[docId] : null) }),
        requireAuth: (req, _res, next) => { req.session = { user: { id: user, organizationId: null } }; next(); },
        styleOf: async () => null,
        markingOf: async () => null,
    }));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ code: err.code }));
    const server = app.listen(0);
    try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/studio-documents/${id}/docx`);
        return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
    } finally { server.close(); }
}

test('a page downloads as a Word file under its own name', async () => {
    const res = await get('page');
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-type'), /wordprocessingml/);
    assert.match(res.headers.get('content-disposition'), /Kick-off.notes\.docx/);
    // A .docx is a zip.
    assert.strictEqual(res.body.subarray(0, 2).toString(), 'PK');
});

test('a page of somebody else is not found', async () => {
    assert.strictEqual((await get('page', 'mallory')).status, 404);
});

test('an empty page and a designed document are refused with their reason', async () => {
    const empty = await get('empty');
    assert.deepStrictEqual([empty.status, JSON.parse(empty.body).code], [400, 'document_empty']);
    const quote = await get('quote');
    assert.deepStrictEqual([quote.status, JSON.parse(quote.body).code], [400, 'document_not_page']);
});
