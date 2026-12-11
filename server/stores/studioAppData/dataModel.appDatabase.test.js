'use strict';

/**
 * A data model save with app data in a database of its own (stores/appDataDb.mts): the table change
 * runs in a transaction on the app database that commits with the core one (the model and its
 * version), and a save that fails leaves nothing behind in either. Two PGlites stand in for the two
 * databases; the migration is a stand-in that records where it ran.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/dataModel.appDatabase.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const appData = require('../appDataDb.mts');

const appPg = newPglite();
const run = { fail: false, idle: null, guard: null };
const IDLE = "SELECT current_setting('idle_in_transaction_session_timeout') AS v";
const { pg, close, saveDataModel, init } = require('../../testUtils/pgliteDataModelSaver').pgliteDataModelSaver({
    isPg: () => true,
    withAppData: (fn, core) => appData.withAppDataTransaction(fn, core),
    applyMigration: async (_owner, appId, _plan, { client }) => {
        // PGlite has one session per database, so these read the settings of the two open transactions.
        run.idle = { core: (await pg.query(IDLE)).rows[0].v, app: (await client.query(IDLE)).rows[0].v };
        await client.query(`CREATE TABLE IF NOT EXISTS "migrated_${appId.replace(/-/g, '_')}" (v INT)`);
        if (run.fail) throw new Error('the migration failed');
        return { applied: 1, skipped: [], probed: [] };
    },
    // The row guard and restore points (migrationGuard.mts), as a stand-in that records where it ran.
    guardMigration: async (input) => (run.guard ? run.guard(input) : null),
});

const field = (id, key) => ({ id, key, name: key, type: 'text', required: false, unique: false });
const MODEL = { modelVersion: 1, roles: [], roleMapping: { default: 'app', byGroup: {} },
    tables: [{ id: 'tbl_aaaaaa', key: 'people', name: 'people', icon: null, fields: [field('fld_aaaaa1', 'title')], access: { default: 'app', roles: {}, rowFilters: {} } }] };

const tableIn = async (db, name) => (await db.query('SELECT count(*)::int AS n FROM pg_tables WHERE tablename = $1', [name])).rows[0].n === 1;
const metaVersion = async (id) => (await pg.query('SELECT model_version FROM studio_app_data_meta WHERE app_id = $1', [id])).rows[0]?.model_version;

test.before(async () => {
    await init();
    await pg.query("INSERT INTO studio_apps (id, user_id, name) VALUES ('app-1', 'owner-1', 'A'), ('app-2', 'owner-1', 'B')");
    // The pools' own idle limit (db.js, stores/appDataDb.mts), as the session's value.
    await pg.query('SET idle_in_transaction_session_timeout = 60000');
    await appPg.query('SET idle_in_transaction_session_timeout = 60000');
    appData._setAppDataPoolForTests({ query: pgliteQuery(appPg), connect: async () => ({ query: pgliteQuery(appPg), release() {} }) });
});
test.after(async () => {
    appData._setAppDataPoolForTests(null);
    await appPg.close();
    await close();
});

test('the table change lands in the app database, the model and its version in the core database', async () => {
    const saved = await saveDataModel('app-1', 'owner-1', MODEL);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(await tableIn(appPg, 'migrated_app_1'), true);
    assert.equal(await tableIn(pg, 'migrated_app_1'), false, 'nothing of the app data in the core database');
    assert.ok(Number(await metaVersion('app-1')) >= 1);
});

test('a long migration is not cut by the idle limit: neither transaction has one while the other works, and both get it back after', async () => {
    run.idle = null;
    const saved = await saveDataModel('app-1', 'owner-1', { ...MODEL, tables: [{ ...MODEL.tables[0], fields: [...MODEL.tables[0].fields, field('fld_aaaaa2', 'note')] }] });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.deepEqual(run.idle, { core: '0', app: '0' });
    assert.equal((await pg.query(IDLE)).rows[0].v, '1min');
    assert.equal((await appPg.query(IDLE)).rows[0].v, '1min');
});

test('a save that fails leaves nothing in the app database and nothing in the core database', async () => {
    run.fail = true;
    try {
        await assert.rejects(saveDataModel('app-2', 'owner-1', MODEL), /the migration failed/);
    } finally { run.fail = false; }
    assert.equal(await tableIn(appPg, 'migrated_app_2'), false, 'the app transaction rolled back');
    assert.equal(await metaVersion('app-2'), undefined, 'the core transaction rolled back');
});

test('a refusal before the migration opens nothing on the app database for long: another owner is not found', async () => {
    const refused = await saveDataModel('app-1', 'someone-else', MODEL);
    assert.equal(refused.notFound, true);
    // The app database still answers on its one connection: the refused transaction was closed.
    assert.deepEqual((await appPg.query('SELECT 1 AS ok')).rows, [{ ok: 1 }]);
});

test('the migration guard works on the app database and records its restore points in the core database', async () => {
    run.guard = async ({ client, core }) => {
        await client.query('CREATE TABLE IF NOT EXISTS "guard_counted" (v INT)');
        await core.query('CREATE TABLE IF NOT EXISTS "guard_points" (v INT)');
        return { after: async () => ({ restorePoints: [], restored: 0 }) };
    };
    try {
        const saved = await saveDataModel('app-1', 'owner-1', { ...MODEL, tables: [{ ...MODEL.tables[0], fields: [...MODEL.tables[0].fields, field('fld_aaaaa3', 'more')] }] });
        assert.equal(saved.ok, true, JSON.stringify(saved));
    } finally { run.guard = null; }
    assert.equal(await tableIn(appPg, 'guard_counted'), true, 'the guard counts on the client that runs the migration');
    assert.equal(await tableIn(pg, 'guard_counted'), false);
    assert.equal(await tableIn(pg, 'guard_points'), true, 'the points are recorded in the core database');
    assert.equal(await tableIn(appPg, 'guard_points'), false);
});

test('a row loss the guard finds after the migration rolls back both databases', async () => {
    run.guard = async ({ client, core }) => {
        await client.query('CREATE TABLE "guard_lost" (v INT)');
        await core.query('CREATE TABLE "guard_lost_points" (v INT)');
        return { after: async () => { throw Object.assign(new Error('rows lost in the migration'), { status: 409 }); } };
    };
    try {
        await assert.rejects(saveDataModel('app-2', 'owner-1', MODEL), /rows lost in the migration/);
    } finally { run.guard = null; }
    assert.equal(await tableIn(appPg, 'migrated_app_2'), false, 'the app transaction rolled back');
    assert.equal(await tableIn(appPg, 'guard_lost'), false);
    assert.equal(await tableIn(pg, 'guard_lost_points'), false, 'the core transaction rolled back');
    assert.equal(await metaVersion('app-2'), undefined);
});
