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
 * The same holds for an app whose data moved to the separate app database (a second PGlite here):
 * its schema goes there before the row, and while that database cannot be reached nothing goes.
 *
 * Run: cd server && node --test stores/studioApp/deleteApp.moveDuringDelete.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { newPglite } = require('../../testUtils/pgliteTemplate');
const { transactionAttachmentId } = require('../../utils/studioAttachmentObject.mts');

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
const forgottenReports = [];
deps.install({
    reportState: () => ({ forgetAppReports: async (appId) => { forgottenReports.push(appId); } }),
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
        CREATE TABLE studio_app_attachments (id TEXT PRIMARY KEY, app_id TEXT NOT NULL, owner_user_id TEXT NOT NULL, sha256 TEXT NOT NULL);
        CREATE TABLE studio_app_retention_blobs (
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            owner_user_id TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY (app_id, owner_user_id, sha256)
        );
    `);
});

after(async () => { await pg.close(); await appPg.close(); });

test('a move that commits during the delete leaves no app schema behind', async () => {
    await pg.query(`INSERT INTO studio_apps (id, user_id, name) VALUES ($1, 'owner1', 'Moving')`, [APP]);
    const out = await apps.deleteStudioApp(APP, 'owner1');
    assert.ok(out && out.id === APP);
    assert.strictEqual((await pg.query('SELECT 1 FROM studio_apps WHERE id = $1', [APP])).rows.length, 0);
    assert.strictEqual(await schemaExists(`app_${APP}`), false, 'the schema the move created goes with the row');
    assert.ok(invalidated.includes(APP), 'what the engine cached about the app is dropped');
    assert.deepEqual(forgottenReports, [APP], 'its report records go with it: opt-outs, threshold states, delivery marks');
});

test('an app that stays on SQLite has no schema to drop, and the delete still succeeds', async () => {
    const other = 'a1b2c3d4-0000-4000-8000-00000000bbbb';
    await pg.query(`INSERT INTO studio_apps (id, user_id, name) VALUES ($1, 'owner1', 'Stays')`, [other]);
    deps.install({ studioAppDbStore: () => ({ reset: async () => {}, invalidate: async () => {} }) });
    const out = await apps.deleteStudioApp(other, 'owner1');
    assert.ok(out && out.id === other);
    assert.strictEqual((await pg.query('SELECT 1 FROM studio_apps WHERE id = $1', [other])).rows.length, 0);
});

test('delete removes shared files and pending retention objects for the app owner exactly once', async (t) => {
    const app = 'a1b2c3d4-0000-4000-8000-00000000eeee';
    const shared = 'a'.repeat(64);
    const retired = transactionAttachmentId();
    const foreign = 'b'.repeat(64);
    const deleted = [];
    deps.install({ storageStore: () => ({
        isAvailable: () => true,
        buildStudioAppKey: (owner, id) => `studio-apps/${owner}/${id}/data.db`,
        buildStudioAppAttachmentKey: (owner, id, key) => `studio-apps/${owner}/${id}/attachments/${key}`,
        deleteFile: async (key) => { deleted.push(key); },
    }) });
    t.after(() => deps.install({ storageStore: () => ({ isAvailable: () => false }) }));
    await pg.query('INSERT INTO studio_apps (id, user_id) VALUES ($1, $2)', [app, 'owner1']);
    await pg.query('INSERT INTO studio_app_attachments VALUES ($1, $2, $3, $4)', ['shared', app, 'owner1', shared]);
    await pg.query(
        'INSERT INTO studio_app_retention_blobs VALUES ($1, $2, $3), ($1, $2, $4), ($1, $5, $6)',
        [app, 'owner1', shared, retired, 'owner2', foreign],
    );
    const removed = await apps.deleteStudioApp(app, 'owner1');
    assert.strictEqual(removed.id, app);
    assert.deepEqual(deleted.sort(), [
        `studio-apps/owner1/${app}/attachments/${shared}`,
        `studio-apps/owner1/${app}/attachments/${retired}`,
        `studio-apps/owner1/${app}/data.db`,
    ]);
    assert.strictEqual((await pg.query('SELECT 1 FROM studio_app_retention_blobs WHERE app_id = $1', [app])).rows.length, 0);
});

// ── App data in the separate app database ───────────────────────────────────

const appPg = newPglite();
const appDb = { configured: true, answers: true };
const appSchemaThere = async (id) => (await appPg.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [`app_${id}`])).rows.length > 0;

/** An app whose row names the app database, with a schema there and the engine's reset a no-op. */
async function movedApp(id) {
    await pg.query(`ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS data_database TEXT NOT NULL DEFAULT 'core'`);
    await pg.query(`INSERT INTO studio_apps (id, user_id, name, engine, data_database) VALUES ($1, 'owner1', 'Moved', 'pg', 'app')`, [id]);
    await appPg.exec(`CREATE SCHEMA "app_${id}"; CREATE TABLE "app_${id}".contacts (id TEXT PRIMARY KEY); INSERT INTO "app_${id}".contacts VALUES ('r1');`);
    deps.install({
        studioAppDbStore: () => ({ reset: async () => {}, invalidate: async () => {} }),
        appDataDb: () => ({
            appDataPool: () => (appDb.configured ? {} : null),
            appDatabaseReachable: async () => appDb.answers,
            runAppData: async (sql) => {
                if (!appDb.answers) throw new Error('connection refused');
                return appPg.query(sql);
            },
        }),
    });
}
const rowThere = async (id) => (await pg.query('SELECT 1 FROM studio_apps WHERE id = $1', [id])).rows.length > 0;

test('an app whose data is in the app database: its schema goes there, then the row', async () => {
    const id = 'a1b2c3d4-0000-4000-8000-00000000cccc';
    await movedApp(id);
    const out = await apps.deleteStudioApp(id, 'owner1');
    assert.ok(out && out.id === id);
    assert.strictEqual(await rowThere(id), false);
    assert.strictEqual(await appSchemaThere(id), false, 'nothing of the app is left in the app database');
});

test('without the app database configured, or when it does not answer, nothing is deleted (503)', async () => {
    const id = 'a1b2c3d4-0000-4000-8000-00000000dddd';
    await movedApp(id);
    const refused = (e) => e.status === 503 && e.code === 'app_database_unavailable' && e.expose === true;
    for (const state of [{ configured: false, answers: true }, { configured: true, answers: false }]) {
        Object.assign(appDb, state);
        await assert.rejects(apps.deleteStudioApp(id, 'owner1'), refused);
        assert.strictEqual(await rowThere(id), true, `the row stays (${JSON.stringify(state)})`);
        assert.strictEqual(await appSchemaThere(id), true);
    }
    // It answers again, but fails on the drop itself: the core transaction rolls back and the row stays.
    Object.assign(appDb, { configured: true, answers: true });
    deps.install({ appDataDb: () => ({ appDataPool: () => ({}), appDatabaseReachable: async () => true, runAppData: async () => { throw new Error('lost'); } }) });
    await assert.rejects(apps.deleteStudioApp(id, 'owner1'), refused);
    assert.strictEqual(await rowThere(id), true);
});
