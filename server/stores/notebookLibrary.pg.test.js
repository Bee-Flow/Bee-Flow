'use strict';

/**
 * Notebooks in the Documents library, against a REAL Postgres (PGlite behind
 * db.js's pool, testUtils/pglitePool.js), with no module mocking.
 *
 *   - an existing notebook is a library row of type 'notebook' with no copy:
 *     listed, searched, sorted and counted together with the documents;
 *   - only for a reader the route let through the notebook gates
 *     (`includeNotebooks`), only the owner's own, and only where the filters
 *     leave room for a notebook (never a template or team view); archived
 *     like a document, into its owner's Archived view only;
 *   - filed in a folder and under categories by its owner; a deleted folder's
 *     notebooks move up to its parent, as its documents do.
 *
 * Run: cd server && node --test stores/notebookLibrary.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');

const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const documents = require('./documentStore');
const notebooks = require('./notebookStore');
const library = require('./notebookLibrary');

let research;
let draft;
let page;

before(async () => {
    await pg.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT);
        INSERT INTO users VALUES ('alice','org1'), ('bob','org1');
        CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT NOT NULL DEFAULT '');`);
    await documents.initDB();
    await notebooks.initDB();
    research = await notebooks.createNotebook({ userId: 'alice', name: 'Market research', description: 'Competitors', organizationId: 'org1' });
    await notebooks.addSource({ notebookId: research.id, type: 'text', name: 'Notes', contentText: 'some text', wordCount: 2 });
    await notebooks.addSource({ notebookId: research.id, type: 'url', name: 'Site' });
    draft = await notebooks.createNotebook({ userId: 'bob', name: 'Bob only', organizationId: 'org1' });
    page = await documents.createDocument({ userId: 'alice', name: 'Meeting page', docType: 'page', bodyHtml: '<p>Hi</p>' });
    await documents.createDocument({ userId: 'alice', name: 'Offer template', kind: 'template' });
});

after(close);

const ids = (list) => list.documents.map((d) => d.id);

test('an existing notebook is a document of type notebook in its owner\'s library', async () => {
    const list = await documents.listDocumentsPage('alice', { kind: 'document', includeNotebooks: true });
    assert.deepStrictEqual(new Set(ids(list)), new Set([research.id, page.id]));
    assert.strictEqual(list.total, 2);
    const row = list.documents.find((d) => d.id === research.id);
    assert.strictEqual(row.docType, 'notebook');
    assert.strictEqual(row.kind, 'document');
    assert.strictEqual(row.visibility, 'private');
    assert.strictEqual(row.userId, 'alice');
    assert.strictEqual(row.sourceCount, 2);
    // A document row carries no source count.
    assert.strictEqual(list.documents.find((d) => d.id === page.id).sourceCount, undefined);
});

test('without the notebook gates the library is documents only', async () => {
    const list = await documents.listDocumentsPage('alice', { kind: 'document' });
    assert.deepStrictEqual(ids(list), [page.id]);
    assert.strictEqual(list.total, 1);
});

test('the filters decide whether a notebook can be in the list at all', async () => {
    const only = await documents.listDocumentsPage('alice', { kind: 'document', docType: 'notebook', includeNotebooks: true });
    assert.deepStrictEqual(ids(only), [research.id]);
    const pages = await documents.listDocumentsPage('alice', { kind: 'document', docType: 'page', includeNotebooks: true });
    assert.deepStrictEqual(ids(pages), [page.id]);
    const designed = await documents.listDocumentsPage('alice', { kind: 'document', docType: 'designed', includeNotebooks: true });
    assert.deepStrictEqual(ids(designed), []);
    for (const options of [{ kind: 'template' }, { kind: 'document', visibility: 'team' }, { kind: 'document', archived: true }]) {
        const list = await documents.listDocumentsPage('alice', { ...options, includeNotebooks: true });
        assert.ok(!ids(list).includes(research.id), JSON.stringify(options));
    }
    const search = await documents.listDocumentsPage('alice', { kind: 'document', query: 'competitor', includeNotebooks: true });
    assert.deepStrictEqual(ids(search), [research.id]);
});

test('sorting and paging run over documents and notebooks together', async () => {
    const byName = await documents.listDocumentsPage('alice', { kind: 'document', sort: 'name', includeNotebooks: true });
    assert.deepStrictEqual(byName.documents.map((d) => d.name), ['Market research', 'Meeting page']);
    const second = await documents.listDocumentsPage('alice', { kind: 'document', sort: 'name', limit: 1, offset: 1, includeNotebooks: true });
    assert.deepStrictEqual(second.documents.map((d) => d.name), ['Meeting page']);
    assert.strictEqual(second.total, 2);
    // An offset past the end still knows how many there are.
    const past = await documents.listDocumentsPage('alice', { kind: 'document', limit: 1, offset: 5, includeNotebooks: true });
    assert.deepStrictEqual(past.documents, []);
    assert.strictEqual(past.total, 2);
});

test('the owner files a notebook in a folder and under categories; nobody else can', async () => {
    const folder = await documents.createFolder('alice', 'Clients');
    const filed = await library.setNotebookFiling('alice', research.id, { folderId: folder.id, categories: [' Acme ', 'Acme', 'Q3'] }, documents.assertFolder);
    assert.deepStrictEqual(filed, { folderId: folder.id, categories: ['Acme', 'Q3'] });
    assert.strictEqual(await library.setNotebookFiling('bob', research.id, { categories: ['x'] }, documents.assertFolder), null);
    // Somebody else's folder is refused.
    const bobs = await documents.createFolder('bob', 'Mine');
    await assert.rejects(library.setNotebookFiling('alice', research.id, { folderId: bobs.id }, documents.assertFolder), (e) => e.status === 404);

    const inFolder = await documents.listDocumentsPage('alice', { kind: 'document', folderId: folder.id, includeNotebooks: true });
    assert.deepStrictEqual(ids(inFolder), [research.id]);
    const root = await documents.listDocumentsPage('alice', { kind: 'document', folderId: '', includeNotebooks: true });
    assert.deepStrictEqual(ids(root), [page.id]);
    const tagged = await documents.listDocumentsPage('alice', { kind: 'document', category: 'Q3', includeNotebooks: true });
    assert.deepStrictEqual(ids(tagged), [research.id]);
    // Filing is not an edit: the notebook's version is untouched.
    assert.strictEqual((await notebooks.getNotebook(research.id, 'alice')).version, research.version || 0);

    await documents.deleteFolder('alice', folder.id);
    const after = await documents.listDocumentsPage('alice', { kind: 'document', folderId: '', includeNotebooks: true });
    assert.ok(ids(after).includes(research.id));
});

test('somebody else\'s notebook is never in my library', async () => {
    const list = await documents.listDocumentsPage('alice', { kind: 'document', includeNotebooks: true });
    assert.ok(!ids(list).includes(draft.id));
});

test('an archived notebook leaves the library, its shares and its project, and waits in its owner\'s Archived view', async () => {
    const shelf = await notebooks.createNotebook({ userId: 'alice', name: 'Shelved study', organizationId: 'org1' });
    await pg.query(`INSERT INTO projects (id, owner_id, organization_id) VALUES ('p-shelf', 'alice', 'org1')`);
    await pg.query(`UPDATE notebooks SET sharing_audience = 'organisation', project_id = 'p-shelf' WHERE id = $1`, [shelf.id]);
    // Shared with the organisation: bob reads it, in his library too.
    assert.strictEqual(await notebooks.resolveNotebookRole(shelf.id, 'bob'), 'viewer');
    assert.ok(ids(await documents.listDocumentsPage('bob', { kind: 'document', includeNotebooks: true })).includes(shelf.id));
    assert.strictEqual((await notebooks.countProjectNotebooks(['p-shelf'])).get('p-shelf'), 1);

    const archived = await library.setNotebookArchived('alice', shelf.id, true);
    assert.strictEqual(archived.id, shelf.id);
    assert.deepStrictEqual(await library.ownNotebookState('alice', shelf.id), { archived: true });
    // Out of every live list, the owner's included.
    assert.ok(!ids(await documents.listDocumentsPage('alice', { kind: 'document', includeNotebooks: true })).includes(shelf.id));
    assert.ok(!ids(await documents.listDocumentsPage('bob', { kind: 'document', includeNotebooks: true })).includes(shelf.id));
    await require('./notebookConversationStore').initDB();
    assert.ok(!(await notebooks.listNotebookCards('alice')).some((c) => c.id === shelf.id));
    assert.deepStrictEqual((await notebooks.listProjectNotebooks('p-shelf')).map((c) => c.id), []);
    assert.strictEqual((await notebooks.countProjectNotebooks(['p-shelf'])).get('p-shelf'), undefined);
    // Its recipients and project members no longer reach it; its owner still does.
    assert.strictEqual(await notebooks.resolveNotebookRole(shelf.id, 'bob'), null);
    assert.strictEqual(await notebooks.getNotebook(shelf.id, 'bob'), null);
    const own = await notebooks.getNotebook(shelf.id, 'alice');
    assert.deepStrictEqual([own.role, own.archived], ['owner', true], 'its owner reads it, and is told it is archived');
    // The owner's Archived view lists it (also under the notebook type); nobody else's does.
    const view = await documents.listDocumentsPage('alice', { archived: true, includeNotebooks: true });
    const row = view.documents.find((d) => d.id === shelf.id);
    assert.ok(row, 'in the Archived view');
    assert.strictEqual(row.archived, true);
    assert.deepStrictEqual(ids(await documents.listDocumentsPage('alice', { archived: true, docType: 'notebook', includeNotebooks: true })), [shelf.id]);
    assert.ok(!ids(await documents.listDocumentsPage('bob', { archived: true, includeNotebooks: true })).includes(shelf.id));
    // Only the owner archives or restores.
    assert.strictEqual(await library.setNotebookArchived('bob', shelf.id, false), null);
    assert.strictEqual(await library.ownNotebookState('bob', shelf.id), null);

    // Restored: back in the library, its project and its shares.
    assert.ok(await library.setNotebookArchived('alice', shelf.id, false));
    assert.strictEqual(await library.setNotebookArchived('alice', shelf.id, false), null, 'a live notebook is not restored');
    assert.ok(ids(await documents.listDocumentsPage('alice', { kind: 'document', includeNotebooks: true })).includes(shelf.id));
    assert.strictEqual(await notebooks.resolveNotebookRole(shelf.id, 'bob'), 'viewer');
    assert.deepStrictEqual((await notebooks.listProjectNotebooks('p-shelf')).map((c) => c.id), [shelf.id]);
});

test('a library row says whether a Solution stage manages it', async () => {
    const managed = await documents.createDocument({ userId: 'alice', name: 'Stage offer', kind: 'template' });
    const free = await documents.createDocument({ userId: 'alice', name: 'Dev offer', kind: 'template' });
    await pg.query(`INSERT INTO projects (id, owner_id, organization_id) VALUES ('p-uat', 'alice', 'org1'), ('p-dev', 'alice', 'org1')`);
    await pg.query('UPDATE studio_documents SET solution_project_id = $2 WHERE id = $1', [managed.id, 'p-uat']);
    await pg.query('UPDATE studio_documents SET solution_project_id = $2 WHERE id = $1', [free.id, 'p-dev']);
    // Without a stages table nothing is managed.
    let list = await documents.listDocumentsPage('alice', { kind: 'template' });
    assert.ok(list.documents.every((d) => d.managed === false));
    await pg.exec(`CREATE TABLE solution_stages (project_id TEXT PRIMARY KEY, solution_id TEXT, stage TEXT, current_release_seq INT);
        INSERT INTO solution_stages VALUES ('p-uat', 'p-dev', 'uat', 1);`);
    list = await documents.listDocumentsPage('alice', { kind: 'template', includeNotebooks: true });
    const byId = Object.fromEntries(list.documents.map((d) => [d.id, d.managed]));
    assert.strictEqual(byId[managed.id], true);
    assert.strictEqual(byId[free.id], false);
    const notebookRows = (await documents.listDocumentsPage('alice', { kind: 'document', includeNotebooks: true })).documents.filter((d) => d.docType === 'notebook');
    assert.ok(notebookRows.length && notebookRows.every((d) => d.managed === false));
});

test('a library row says who it is shared with: some people, or the whole organisation', async () => {
    await pg.query(`INSERT INTO users VALUES ('carol','org1'), ('dave','org1')`);
    const mine = await documents.createDocument({ userId: 'carol', name: 'Mine', bodyHtml: '<p>a</p>' });
    const some = await documents.createDocument({ userId: 'carol', name: 'Some', bodyHtml: '<p>b</p>' });
    const all = await documents.createDocument({ userId: 'carol', name: 'All', bodyHtml: '<p>c</p>' });
    const team = await documents.createDocument({ userId: 'carol', name: 'Team template', kind: 'template', visibility: 'team', organizationId: 'org1' });
    const nbMine = await notebooks.createNotebook({ userId: 'carol', name: 'Nb mine', organizationId: 'org1' });
    const nbSome = await notebooks.createNotebook({ userId: 'carol', name: 'Nb some', organizationId: 'org1' });
    const nbAll = await notebooks.createNotebook({ userId: 'carol', name: 'Nb all', organizationId: 'org1' });
    await pg.query(`UPDATE studio_documents SET organization_id = 'org1', sharing_audience = 'restricted', shared_user_ids = '["dave"]' WHERE id = $1`, [some.id]);
    await pg.query(`UPDATE studio_documents SET organization_id = 'org1', sharing_audience = 'organisation' WHERE id = $1`, [all.id]);
    await pg.query(`UPDATE notebooks SET sharing_audience = 'restricted', shared_user_ids = '["dave"]' WHERE id = $1`, [nbSome.id]);
    await pg.query(`UPDATE notebooks SET sharing_audience = 'organisation' WHERE id = $1`, [nbAll.id]);

    // Carol's own rows (alice's organisation-wide notebook is in her library too).
    const rows = (await documents.listDocumentsPage('carol', { kind: 'document', includeNotebooks: true })).documents.filter((d) => d.userId === 'carol');
    const said = Object.fromEntries(rows.map((d) => [d.name, [d.visibility, d.audience]]));
    assert.deepStrictEqual(said, {
        Mine: ['private', 'private'], Some: ['team', 'restricted'], All: ['team', 'organisation'],
        'Nb mine': ['private', 'private'], 'Nb some': ['team', 'restricted'], 'Nb all': ['team', 'organisation'],
    });
    // A team template from before per-person sharing is the whole organisation's.
    const templates = (await documents.listDocumentsPage('carol', { kind: 'template' })).documents;
    assert.strictEqual(templates.find((d) => d.id === team.id).audience, 'organisation');

    // The Visibility filter tells the two apart; "team" is still both.
    const names = async (visibility) => (await documents.listDocumentsPage('carol', { kind: 'document', includeNotebooks: true, visibility })).documents
        .filter((d) => d.userId === 'carol').map((d) => d.name).sort();
    assert.deepStrictEqual(await names('restricted'), ['Nb some', 'Some']);
    assert.deepStrictEqual(await names('organisation'), ['All', 'Nb all']);
    assert.deepStrictEqual(await names('team'), ['All', 'Nb all', 'Nb some', 'Some']);
    assert.deepStrictEqual(await names('private'), ['Mine', 'Nb mine']);
    assert.ok(mine && nbMine);
});
