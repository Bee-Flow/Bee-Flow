/**
 * What the Studio Documents routes accept (routes/studioDocuments.js).
 *
 *   - `?docType=invoce` listed every type: an unknown type was dropped, not
 *     refused.
 *   - `?limit=abc` became 100 without a word.
 *   - a misspelled `expectedVersionId` answered 428 as if the revision had
 *     never been read; `mode: "desing"` on the assistant ran as design.
 *   - the deck-template route echoed an internal error's text on a 500.
 *
 * No refused request reaches the database; the session is checked first.
 * POST /, PATCH /:id and the house-style bodies stay open (see the file).
 *
 * Run: cd server && node --test routes/studioDocuments.validation.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../testUtils/routeHarness');
const { ladderPglite } = require('../testUtils/pgliteTemplate');
const { insertRow } = require('../testUtils/pgliteSeed');

// The router runs on the boot ladder's schema on PGlite; every statement is recorded.
const pg = ladderPglite();
const { db, api } = h.routeUnderTest(test, '/api/studio-documents', () => require('./studioDocuments'), { pg });

test('a list filter the library does not have is refused, not dropped', async () => {
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents?docType=invoce'), 'query.docType', /document type/);
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents?limit=abc'), 'query.limit', /whole number/);
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents?sort=newest'), 'query.sort', /updated, oldest, created or name/);
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents?archived=yes'), 'query.archived', /archived/);
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents?knd=section'), 'query', /"knd"/);
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents?visibility=public'), 'query.visibility', /restricted or organisation/);
    assert.deepStrictEqual(db.queries, []);
});

test('the Visibility filter tells some people from the whole organisation', async () => {
    for (const visibility of ['private', 'team', 'restricted', 'organisation']) {
        const res = await api.call('GET', `/api/studio-documents?visibility=${visibility}`);
        assert.strictEqual(res.status, 200, `${visibility}: ${res.text}`);
    }
});

test('the per-document bodies take only their own keys', async () => {
    const post = (path, body) => api.call('POST', `/api/studio-documents/d1${path}`, { body });
    h.assertRefused(assert, await post('/insert-section', { sourceId: 's1', expectedVersion: 'v1' }), 'body', /"expectedVersion"/);
    h.assertRefused(assert, await post('/ai-proposal', { message: 'Make it blue', mode: 'desing' }), 'body.mode', /design, content or applicability/);
    h.assertRefused(assert, await post('/duplicate', { kind: 'copy' }), 'body.kind');
    h.assertRefused(assert, await post('/versions/v1/restore', { versionId: 'v2' }), 'body', /"versionId"/);
    h.assertRefused(assert, await post('/versions', { name: 'x'.repeat(81) }), 'body.name', /80 characters/);
    h.assertRefused(assert, await post('/versions', { name: 'Final', title: 'Final' }), 'body', /"title"/);
    h.assertRefused(assert, await post('/presence', { clientId: 'short', state: 'viewing' }), 'body.clientId', /8 to 64/);
    h.assertRefused(assert, await post('/presence', { clientId: 'client-0001', state: 'typing' }), 'body.state', /viewing, editing or left/);
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents/d1/versions?limit=500'), 'query.limit', /1 to 100/);
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents/d1/pdf?version=v1'), 'query', /"version"/);
    assert.deepStrictEqual(db.queries, []);
});

test('the session is checked before the query', async () => {
    const res = await api.call('GET', '/api/studio-documents?docType=invoce', { user: null });
    assert.strictEqual(res.status, 401);
    assert.deepStrictEqual(db.queries, []);
});

test('a valid list reaches the store and answers as before', async () => {
    const res = await api.call('GET', '/api/studio-documents?kind=template&folderId=&sort=name&limit=30&offset=0');
    assert.strictEqual(res.status, 200, res.text);
    // `notebooks` / `spreadsheets`: whether this reader may have them. Notebooks
    // stay behind the beta switch, which no session passes here; spreadsheets
    // left the beta (#164) and only need the module and the licence feature.
    assert.deepStrictEqual(res.body, { documents: [], total: 0, people: {}, notebooks: false, spreadsheets: true, categories: [] });
    // The session's user, in the organisation the list scopes to.
    await insertRow(pg, 'users', { id: 'u1', username: 'u1', organizationId: 'org1' });
    await insertRow(pg, 'studio_documents', { id: 'tpl-1', user_id: 'u1', organization_id: 'org1', name: 'Mine', kind: 'template', doc_type: 'page', archived: false });
    const again = await api.call('GET', '/api/studio-documents?kind=template&folderId=&sort=name&limit=30&offset=0');
    assert.strictEqual(again.status, 200, again.text);
    assert.deepStrictEqual(again.body.documents.map((d) => d.id), ['tpl-1'], 'the store read the row');
});

test('a period is a moment the store narrows the list to; anything else is refused', async () => {
    h.assertRefused(assert, await api.call('GET', '/api/studio-documents?updatedAfter=yesterday'), 'query.updatedAfter', /ISO time/);
    const since = '2026-12-01T00:00:00.000Z';
    db.calls.length = 0;
    const res = await api.call('GET', `/api/studio-documents?sort=name&updatedAfter=${encodeURIComponent(since)}`);
    assert.strictEqual(res.status, 200, res.text);
    const list = db.calls.find((c) => c.sql.includes('total_count'));
    assert.ok(list && list.sql.includes('p.updated_at >=') && list.params.includes(since), 'the list query narrows to the period');
});

test('restoring a document and saving a section take no fields: one sent is refused by name', async () => {
    h.assertRefused(assert, await api.call('POST', '/api/studio-documents/d1/unarchive', { body: { archived: false } }), 'body', /Restoring a document does not take "archived"/);
    h.assertRefused(assert, await api.call('POST', '/api/studio-documents/d1/sections/s1/save', { body: { html: '<p>x</p>' } }), 'body', /Saving a section does not take "html"/);
});
