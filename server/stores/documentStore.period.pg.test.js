'use strict';

/**
 * The library list narrowed to a period on the server (`updatedAfter`), against a real Postgres (PGlite behind
 * db.js): whatever the order, a page holds only what changed since, and the total counts only those.
 *
 * Run: cd server && node --test stores/documentStore.period.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const store = require('./documentStore');

const make = (name) => store.createDocument({ userId: 'alice', name, docType: 'page', settings: { houseStyle: false } });

before(async () => {
    await pg.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT);
        INSERT INTO users VALUES ('alice','org1');
        CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT NOT NULL DEFAULT '');`);
    await store.initDB();
});
after(close);

test('a period leaves out what changed before it, in every order, and the total counts what is left', async () => {
    const fresh = await make('b fresh');
    const old = await make('a old');
    await pg.query(`UPDATE studio_documents SET updated_at = NOW() - interval '40 days' WHERE id = $1`, [old.id]);
    const updatedAfter = new Date(Date.now() - 86_400_000).toISOString();
    for (const sort of ['updated', 'oldest', 'created', 'name']) {
        const page = await store.listDocumentsPage('alice', { sort, updatedAfter, limit: 1 });
        assert.deepStrictEqual(page.documents.map((d) => d.id), [fresh.id], sort);
        assert.strictEqual(page.total, 1, sort);
    }
    // A page past the end still says how many there are.
    assert.strictEqual((await store.listDocumentsPage('alice', { sort: 'name', updatedAfter, limit: 1, offset: 3 })).total, 1);
    assert.strictEqual((await store.listDocumentsPage('alice', { sort: 'name', limit: 1 })).total, 2);
});
