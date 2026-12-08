/**
 * Deleting an app while the server moves it from SQLite to Postgres, against a
 * real Postgres (@electric-sql/pglite).
 *
 * The move holds the app's row locked while it creates app_<id> and copies the
 * rows. A delete in that window finds the app still on SQLite, so the engine's
 * purge refuses (engine_migrating) and drops nothing; the delete then waits on
 * the row lock until the move commits. Removing the row then must take the new
 * schema with it, or the records outlive a delete that was reported as done.
 *
 * Run: cd server && node --test stores/studioApp/deleteApp.moveDuringDelete.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { pgliteDb } = require('../../testUtils/pgliteDb');

const { makeStudioAppWriters } = require('../studioAppStore');
const deps = require('./deps');

const { pg, db } = pgliteDb();

const facade = {
    run: (sql, params) => db.query(sql, params),
    getOne: async (sql, params) => (await db.query(sql, params)).rows[0] || null,
    getAll: async (sql, params) => (await db.query(sql, params)).rows,
    getClient: async () => ({ query: (sql, params) => db.query(sql, params), release() {} }),
};
facade.withTransaction = require('../../testUtils/txFake').withTransactionVia(() => facade.getClient());
const apps = makeStudioAppWriters(facade);

const APP = 'a1b2c3d4-0000-4000-8000-00000000aaaa';
const schemaExists = async (name) => (await pg.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [name])).rows.length > 0;

const invalidated = [];
deps.install({
    // The move commits while the purge runs: the engine still saw the app on SQLite and refused.
    studioAppDbStore: () => ({
        reset: async (_ownerId, appId) => {
            await pg.exec(`CREATE SCHEMA "app_${appId}"; CREATE TABLE "app_${appId}"."contacts" (id TEXT PRIMARY KEY, name TEXT);
                INSERT INTO "app_${appId}"."contacts" VALUES ('r1', 'kept by mistake');`);
            await pg.query(`UPDATE studio_apps SET engine = 'pg' WHERE id = $1`, [appId]);
            throw Object.assign(new Error('This app is being moved; try again'), { code: 'engine_migrating', status: 503 });
        },
        invalidate: async (appId) => { invalidated.push(appId); },
    }),
    storageStore: () => ({ isAvailable: () => false }),
});

before(async () => {
    await pg.exec(`
        CREATE TABLE studio_apps (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, organization_id TEXT, project_id TEXT,
            name TEXT NOT NULL DEFAULT 'Untitled app', description TEXT DEFAULT '', icon TEXT, accent_color TEXT,
            definition JSONB NOT NULL DEFAULT '{}'::jsonb, definition_version INTEGER NOT NULL DEFAULT 1,
            published_definition JSONB, published_version INTEGER, builder_session JSONB,
            is_published BOOLEAN NOT NULL DEFAULT FALSE, shared_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
            published_at TIMESTAMPTZ, engine TEXT NOT NULL DEFAULT 'sqlite',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE studio_app_versions (id TEXT PRIMARY KEY, app_id TEXT NOT NULL, user_id TEXT NOT NULL, definition JSONB NOT NULL);
    `);
});

after(async () => { await pg.close(); });

test('a move that commits during the delete leaves no app schema behind', async () => {
    await pg.query(`INSERT INTO studio_apps (id, user_id, name) VALUES ($1, 'owner1', 'Moving')`, [APP]);
    const out = await apps.deleteStudioApp(APP, 'owner1');
    assert.ok(out && out.id === APP);
    assert.strictEqual((await pg.query('SELECT 1 FROM studio_apps WHERE id = $1', [APP])).rows.length, 0);
    assert.strictEqual(await schemaExists(`app_${APP}`), false, 'the schema the move created goes with the row');
    assert.ok(invalidated.includes(APP), 'what the engine cached about the app is dropped');
});

test('an app that stays on SQLite has no schema to drop, and the delete still succeeds', async () => {
    const other = 'a1b2c3d4-0000-4000-8000-00000000bbbb';
    await pg.query(`INSERT INTO studio_apps (id, user_id, name) VALUES ($1, 'owner1', 'Stays')`, [other]);
    deps.install({ studioAppDbStore: () => ({ reset: async () => {}, invalidate: async () => {} }) });
    const out = await apps.deleteStudioApp(other, 'owner1');
    assert.ok(out && out.id === other);
    assert.strictEqual((await pg.query('SELECT 1 FROM studio_apps WHERE id = $1', [other])).rows.length, 0);
});
