'use strict';

/**
 * The Postgres app engine with app data in a database of its own (stores/appDataDb.mts): two real
 * Postgres databases (two PGlites), the core one with studio_apps, the app one with nothing but app
 * schemas. Every read and write of an app runs on the app database and only after the ownership
 * check against the core database; an app whose row names the other database is refused.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { createPgAppEngine } = require('./pgAppEngine');

const h = { core: null, app: null, coreReads: 0, moving: false };

function engineFor(location) {
    const core = pgliteQuery(h.core);
    return createPgAppEngine({
        runQuery: core,
        getClient: async () => ({ query: pgliteQuery(h.app), release() {} }),
        ownershipQuery: async (sql, params) => { h.coreReads += 1; return core(sql, params); },
        dataLocation: () => location,
        engineMigrating: () => h.moving,
        clearMeta: (_c, appId, ownerId) => core(`UPDATE studio_apps SET db_size = 0 WHERE id = $1 AND user_id = $2`, [appId, ownerId]),
        logPrefix: 'StudioAppDB',
        entityLabel: 'Studio App DB',
        schemaFor: (appId) => 'app_' + appId,
    });
}

before(async () => {
    h.core = newPglite();
    h.app = newPglite();
    await h.core.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'sqlite',
        data_database TEXT NOT NULL DEFAULT 'core', db_sha256 TEXT DEFAULT '', db_size BIGINT DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW());
        INSERT INTO studio_apps (id, user_id, engine, data_database) VALUES
          ('mine', 'alice', 'pg', 'app'), ('waiting', 'alice', 'pg', 'core'), ('gone', 'alice', 'pg', 'app');`);
});
after(async () => { await h.core.close(); await h.app.close(); });

const schemas = async (pg) => (await pg.query(`SELECT nspname FROM pg_namespace WHERE nspname LIKE 'app\\_%' ORDER BY 1`)).rows.map((r) => r.nspname);

test('an app reads and writes on the app database, after the ownership check against the core database', async () => {
    const engine = engineFor('app');
    const before = h.coreReads;
    await engine.applyMigration('alice', 'mine', ['CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)'], { targetVersion: 1 });
    await engine.exec('alice', 'mine', 'INSERT INTO notes (id, body) VALUES (?, ?)', ['n1', 'hello']);
    const read = await engine.query('alice', 'mine', 'SELECT body FROM notes', []);
    assert.deepEqual(read.rows, [{ body: 'hello' }]);
    assert.equal(await engine.getSchemaStamp('alice', 'mine'), 1);
    assert.deepEqual(await schemas(h.app), ['app_mine'], 'the schema is in the app database');
    assert.deepEqual(await schemas(h.core), [], 'and nothing of it in the core database');
    assert.equal(h.coreReads - before, 1, 'one read of the core database, then the same cache as before');
});

test('another user is refused by the check against the core database, also on a cache hit', async () => {
    const engine = engineFor('app');
    await engine.query('alice', 'mine', 'SELECT 1 AS x', []);
    await assert.rejects(engine.query('mallory', 'mine', 'SELECT 1 AS x', []), /owned by another user/);
    await assert.rejects(engine.exec('mallory', 'mine', 'INSERT INTO notes (id, body) VALUES (?, ?)', ['n2', 'x']), /owned by another user/);
    assert.equal((await h.app.query(`SELECT count(*)::int AS n FROM app_mine.notes`)).rows[0].n, 1);
    await assert.rejects(engine.query('alice', 'nobody', 'SELECT 1 AS x', []), (e) => e.status === 404);
});

test('an app whose data is still in the core database waits while the move runs, and is refused after a failed one', async () => {
    const engine = engineFor('app');
    h.moving = true;
    await assert.rejects(engine.query('alice', 'waiting', 'SELECT 1 AS x', []), (e) => e.code === 'engine_migrating' && e.status === 503);
    h.moving = false;
    await assert.rejects(engine.query('alice', 'waiting', 'SELECT 1 AS x', []), (e) => e.code === 'data_not_moved' && e.status === 503 && e.expose === true);
    await assert.rejects(engine.applyMigration('alice', 'waiting', ['CREATE TABLE t (x INT)']), (e) => e.code === 'data_not_moved');
    assert.deepEqual(await schemas(h.app), ['app_mine'], 'no schema was started for it in the app database');
});

test('a server without the app database refuses an app whose data moved there', async () => {
    const engine = engineFor('core');
    await assert.rejects(engine.query('alice', 'mine', 'SELECT 1 AS x', []), (e) => e.code === 'data_elsewhere' && e.status === 503);
});

test('a migration reads where the app is now: a row that moved after it was cached is refused, and no schema is made', async () => {
    const engine = engineFor('core');
    await h.core.query(`INSERT INTO studio_apps (id, user_id, engine, data_database) VALUES ('flips', 'alice', 'pg', 'core')`);
    await engine.query('alice', 'flips', 'SELECT 1 AS x', []); // cached as served from the core database
    await h.core.query(`UPDATE studio_apps SET data_database = 'app' WHERE id = 'flips'`); // another replica moved it
    await assert.rejects(engine.applyMigration('alice', 'flips', ['CREATE TABLE t (x INT)']), (e) => e.code === 'data_elsewhere');
    assert.ok(!(await schemas(h.app)).includes('app_flips'), 'no schema was made again from the stale row');
});

test('reset drops the schema in the app database and clears the size in the core database', async () => {
    const engine = engineFor('app');
    await engine.applyMigration('alice', 'gone', ['CREATE TABLE t (x INT)']);
    await h.core.query(`UPDATE studio_apps SET db_size = 99 WHERE id = 'gone'`);
    await engine.reset('alice', 'gone');
    assert.deepEqual(await schemas(h.app), ['app_mine']);
    assert.equal(Number((await h.core.query(`SELECT db_size FROM studio_apps WHERE id = 'gone'`)).rows[0].db_size), 0);
});
