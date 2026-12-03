'use strict';

/**
 * The library's own acts on a document (libraryItems.mts): importing a file,
 * renaming a folder and deleting an archived document for good, as the route
 * answers them. Organisation isolation: tenantIsolation.matrix.test.js.
 *
 * Run: cd server && node --test routes/studioDocuments/libraryItems.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../../testUtils/routeHarness');
const { makeLibraryItemsRouter } = require('./libraryItems.mts');
const { UnreadableFileError, DOCX_MIME, PDF_MIME } = require('../../usecases/documentImport.mts');

let importResult;
const imported = [];
const router = makeLibraryItemsRouter({
    requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Authentication required' })),
    limiter: (_req, _res, next) => next(),
    deleteForGood: async (id, userId) => {
        if (userId !== 'owner' || !['live', 'archived'].includes(id)) return 'not_found';
        return id === 'live' ? 'not_archived' : 'deleted';
    },
    importFile: async (input) => {
        imported.push(input);
        if (importResult instanceof Error) throw importResult;
        return importResult;
    },
    renameFolder: async (userId, id, name) => (userId === 'owner' && id === 'f1' ? { id, name, parentId: null } : null),
});
const api = h.serve('/api/studio-documents', router);
test.after(api.close);
test.beforeEach(() => { imported.length = 0; importResult = { id: 'p1', name: 'Plan', docType: 'file' }; });

const as = (id) => ({ id, organizationId: 'org1' });

test('only the owner deletes for good, and only from the archive', async () => {
    const del = (id, user) => api.call('DELETE', `/api/studio-documents/${id}/permanently`, { user });
    assert.equal((await del('archived', null)).status, 401);
    assert.equal((await del('archived', as('colleague'))).status, 404);
    const live = await del('live', as('owner'));
    assert.equal(live.status, 409);
    assert.equal(live.body.code, 'document_not_archived');
    assert.deepEqual((await del('archived', as('owner'))).body, { success: true });
});

test('a folder is renamed by its owner, with a name', async () => {
    const rename = (id, user, body) => api.call('PATCH', `/api/studio-documents/folders/${id}`, { user, body });
    assert.deepEqual((await rename('f1', as('owner'), { name: ' Customers ' })).body, { folder: { id: 'f1', name: 'Customers', parentId: null } });
    assert.equal((await rename('f1', as('colleague'), { name: 'Mine' })).status, 404);
    assert.equal((await rename('f1', as('owner'), { name: '  ' })).status, 400);
});

const PDF = Buffer.from('%PDF-1.4\nhello');
/** One multipart upload through a server of its own (the shared harness speaks JSON). */
async function upload(bytes, type, fields = {}) {
    const express = require('express');
    const app = express();
    app.use((req, _res, next) => { req.session = { user: as('owner') }; next(); });
    app.use('/', router);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ code: err.code, error: err.message }));
    const server = app.listen(0);
    try {
        const form = new FormData();
        form.append('file', new Blob([bytes], { type }), 'Plan.pdf');
        for (const [k, v] of Object.entries(fields)) form.append(k, v);
        const res = await fetch(`http://127.0.0.1:${server.address().port}/import-file`, { method: 'POST', body: form });
        return { status: res.status, body: await res.json() };
    } finally { server.close(); }
}

test('a PDF is imported into the folder as the file it is, not converted', async () => {
    const res = await upload(PDF, PDF_MIME, { folderId: 'f1' });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body, { document: { id: 'p1', name: 'Plan', docType: 'file' }, picturesLeftOut: false });
    assert.deepEqual(imported[0].file.buffer, PDF, 'the bytes that came in are what is kept');
    assert.equal(imported[0].userId, 'owner');
    assert.equal(imported[0].folderId, 'f1');
});

test('a file of another kind, or one that is not what it says it is, is refused unread', async () => {
    assert.equal((await upload(Buffer.from('a,b'), 'text/csv')).status, 415);
    assert.equal((await upload(PDF, DOCX_MIME)).status, 415);
    assert.deepEqual(imported, []);
});

test('a refusal of the file or the store keeps its status', async () => {
    importResult = new UnreadableFileError('This file has no text that could be read.');
    const unreadable = await upload(PDF, PDF_MIME);
    assert.equal(unreadable.status, 422);
    assert.equal(unreadable.body.code, 'document_import_unreadable');
    importResult = Object.assign(new Error('This file is larger than Documents keeps.'), { status: 413, errorClass: 'file_too_large' });
    assert.equal((await upload(PDF, PDF_MIME)).status, 413);
});
