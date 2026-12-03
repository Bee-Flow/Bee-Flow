'use strict';

/**
 * The library's own questions (document/libraryExtras.mts) against a real
 * Postgres (PGlite behind db.js): categories over every page, a folder's name,
 * the document nobody touched, and deleting an archived document for good.
 *
 * Run: cd server && node --test stores/document/libraryExtras.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const store = require('../documentStore');

const make = (userId, extra = {}) => store.createDocument({ userId, name: 'Untitled page', docType: 'page', settings: { houseStyle: false }, ...extra });

before(async () => {
    await pg.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT);
        INSERT INTO users VALUES ('alice','org1'), ('bob','org1');
        CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT NOT NULL DEFAULT '');`);
    await store.initDB();
});
after(close);

test('an archived document is deleted with its versions by its owner only; a live one stays', async () => {
    const doc = await make('alice');
    assert.deepStrictEqual(await store.ownDocumentState(doc.id, 'alice'), { archived: false, sheetTables: [], docType: 'page' });
    assert.strictEqual(await store.ownDocumentState(doc.id, 'bob'), null);
    assert.strictEqual(await store.removeArchivedDocument(doc.id, 'alice'), false, 'not archived yet');
    await store.deleteDocument(doc.id, 'alice');
    assert.strictEqual(await store.removeArchivedDocument(doc.id, 'bob'), false, 'not his');
    assert.strictEqual(await store.removeArchivedDocument(doc.id, 'alice'), true);
    assert.strictEqual(await store.getDocument(doc.id, 'alice'), null);
    assert.strictEqual((await pg.query('SELECT 1 FROM studio_document_versions WHERE document_id = $1', [doc.id])).rows.length, 0);
});

test('a spreadsheet names the tables its cells are in, for after the delete', async () => {
    const sheet = await store.createDocument({ userId: 'alice', name: 'Budget', docType: 'spreadsheet', sheetTableId: 'dt-9' });
    assert.deepStrictEqual((await store.ownDocumentState(sheet.id, 'alice')).sheetTables, ['dt-9']);
});

test('categories come from every document the reader sees, sorted, archived ones apart', async () => {
    await make('alice', { name: 'a', categories: ['Sales', 'Legal'] });
    const gone = await make('alice', { name: 'b', categories: ['Old'] });
    await make('bob', { name: 'c', categories: ['Private to Bob'] });
    await store.deleteDocument(gone.id, 'alice');
    assert.deepStrictEqual(await store.listCategories('alice'), ['Legal', 'Sales']);
    assert.deepStrictEqual(await store.listCategories('alice', { archived: true }), ['Old']);
});

test('a folder is renamed by its owner only', async () => {
    const folder = await store.createFolder('alice', 'Customers');
    assert.strictEqual(await store.renameFolder('bob', folder.id, 'Taken'), null);
    assert.deepStrictEqual(await store.renameFolder('alice', folder.id, ' Clients '), { id: folder.id, name: 'Clients', parentId: null });
    assert.strictEqual((await store.listFolders('alice'))[0].name, 'Clients');
});

test('untouched is: own, this name, type and place, never changed, shared or filed under a category', async () => {
    const find = (extra = {}) => store.untouchedIds({ userId: 'alice', name: 'Untitled page', docType: 'page', ...extra });
    const blank = await make('alice');
    await make('bob');
    await make('alice', { docType: 'report' });
    await make('alice', { categories: ['Sales'] });
    const edited = await make('alice');
    await store.updateDocument(edited.id, { userId: 'alice' }, { bodyHtml: '<p>typed</p>', expectedVersionId: edited.versionId });
    assert.deepStrictEqual(await find(), [blank.id]);
    assert.deepStrictEqual(await find({ projectId: 'p1' }), []);
    const folder = await store.createFolder('alice', 'Elsewhere');
    assert.deepStrictEqual(await find({ folderId: folder.id }), []);
    await store.updateDocument(blank.id, { userId: 'alice' }, { name: 'Kick-off', expectedVersionId: blank.versionId });
    assert.deepStrictEqual(await find(), []);
});

test('the list narrows to one\'s own and sorts by name or by when it was made', async () => {
    const { documents } = await store.listDocumentsPage('alice', { mine: '1', sort: 'created', limit: 200 });
    assert.ok(documents.every((d) => d.userId === 'alice'));
    const times = documents.map((d) => new Date(d.createdAt || 0).getTime());
    assert.deepStrictEqual(times, [...times].sort((a, b) => b - a));
    const names = (await store.listDocumentsPage('alice', { sort: 'name', limit: 200 })).documents.map((d) => d.name.toLowerCase());
    assert.deepStrictEqual(names, [...names].sort());
});
