/**
 * saveDataModel on Postgres hands the engine the one-time conversion of the
 * app's schema, made from the model the app holds (not the one being saved):
 * the first save on a schema whose stored computed fields are still generated
 * columns converts every table, also the ones the save does not change, in the
 * save's own transaction. The saver from makeDataModelSaver over PGlite and the
 * real per-app engine.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/dataModel.convertBeforePlan.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { createPgAppEngine } = require('../lib/pgAppEngine');
const { makeDataModelSaver } = require('../studioAppDataStore');
const dataModel = require('../../appStudio/dataModel');
const engineFlag = require('../../utils/engineFlag');

const pg = newPglite();
const db = { query: pgliteQuery(pg) };
const client = { query: db.query, release() {} };
const engine = createPgAppEngine({
    runQuery: client.query, getClient: async () => client,
    logPrefix: 'StudioAppDB', entityLabel: 'Studio App DB', schemaFor: (appId) => `app_${appId}`,
});
// The model may name the app's data zone: a save drops the engine's cached one.
const forgotten = [];
const { saveDataModel } = makeDataModelSaver({
    forgetTimeZone: (appId) => forgotten.push(appId),
    getClient: async () => client,
    applyMigration: engine.applyMigration,
    isPg: () => true,
    recountRows: async () => {},
    managedParts: { assertManagedWrite: async () => ({ managed: false }) },
});

const OWNER = 'owner-save';
const APP = 'save1';
const plain = (id, key) => ({ id, key, name: key, type: 'text', required: false, unique: false });
const stored = (id, key, expr) => ({ id, key, name: key, type: 'computed', computed: { expr, stored: true }, required: false, unique: false });
const model = (catalogue, parts) => ({
    modelVersion: 1,
    tables: [
        { id: 'tbl_a00001', key: 'catalogue', name: 'Catalogue', fields: catalogue },
        { id: 'tbl_a00002', key: 'parts', name: 'Parts', fields: parts },
    ],
});
const BRAND = plain('fld_a00001', 'brand');
const NAME = plain('fld_a00002', 'name');
const NOTE = plain('fld_a00003', 'note');
const BRAND_NORM = stored('fld_a00004', 'brand_norm', 'upper(brand)');
const NAME_NORM = stored('fld_a00005', 'name_norm', 'upper(name)');
const CURRENT = model([BRAND, BRAND_NORM], [NAME, NAME_NORM]);

const inSchema = async (sql) => {
    await db.query('BEGIN');
    try {
        await db.query(`SET LOCAL search_path = "app_${APP}", pg_temp`);
        return (await db.query(sql)).rows;
    } finally {
        await db.query('COMMIT');
    }
};

before(async () => {
    // The plans of the save are written for the engine the test names.
    engineFlag._setForTests('pg');
    await pg.exec(`
        CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'pg',
            project_id TEXT, data_model_version INTEGER DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW());
        CREATE TABLE studio_app_data_meta (app_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, model JSONB NOT NULL,
            model_version INTEGER NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW());
        INSERT INTO studio_apps (id, user_id) VALUES ('${APP}', '${OWNER}');
    `);
    // The app as a server left it that kept stored computed fields as generated columns.
    const plainTables = model([BRAND], [NAME]);
    await engine.applyMigration(OWNER, APP, dataModel.migrationPlan({ tables: [] }, plainTables, { dialect: 'pg' }));
    await pg.exec(`
        ALTER TABLE "app_${APP}"."catalogue" ADD COLUMN "brand_norm" TEXT GENERATED ALWAYS AS (upper("brand")) STORED;
        ALTER TABLE "app_${APP}"."parts" ADD COLUMN "name_norm" TEXT GENERATED ALWAYS AS (upper("name")) STORED;
        INSERT INTO "app_${APP}"."parts" (id, name) VALUES ('p1', 'saddle');
    `);
    await db.query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1, $2, $3::jsonb, 1)`, [APP, OWNER, JSON.stringify(CURRENT)]);
});
after(async () => {
    engineFlag._setForTests(null);
    await pg.close();
});

test('the first save converts the whole schema from the model the app holds, and marks it', async () => {
    const saved = await saveDataModel(APP, OWNER, model([BRAND, BRAND_NORM, NOTE], [NAME, NAME_NORM]), { expectedVersion: 1 });
    assert.deepEqual([saved.ok, saved.version], [true, 2]);
    assert.deepEqual(forgotten, [APP], 'the cached data zone is dropped after the save');
    const generated = await inSchema(`SELECT a.attname FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
        WHERE c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema()) AND a.attgenerated = 's' AND a.attnum > 0`);
    assert.deepEqual(generated, [], 'no generated column is left, in the table the save changed or the other');
    assert.deepEqual(await inSchema(`SELECT value FROM "_meta" WHERE key = 'computed_mode'`), [{ value: 'trigger' }]);
    await pg.exec(`INSERT INTO "app_${APP}"."parts" (id, name) VALUES ('p2', 'pedal')`);
    assert.deepEqual((await inSchema('SELECT name_norm FROM parts ORDER BY id')).map((r) => r.name_norm), ['SADDLE', 'PEDAL']);
});

test('what the check of the live app keeps of a save runs after the commit, and not for a save that rolled back', async () => {
    const { setModelSaveGate } = require('./modelSaveGate');
    const kept = [];
    // The model the first test saved, with one new table: nothing of a stored table is rebuilt.
    const next = model([BRAND, BRAND_NORM, NOTE], [NAME, NAME_NORM]);
    next.tables.push({ id: 'tbl_a00003', key: 'notes', name: 'Notes', fields: [plain('fld_a00006', 'text')] });
    setModelSaveGate(async () => ({ ok: true, after: async () => { kept.push((await db.query('SELECT model_version FROM studio_app_data_meta WHERE app_id = $1', [APP])).rows[0].model_version); } }));
    try {
        const failing = makeDataModelSaver({ getClient: async () => client, applyMigration: async () => { throw new Error('migration stopped'); }, isPg: () => true, recountRows: async () => {}, managedParts: { assertManagedWrite: async () => ({ managed: false }) } });
        await assert.rejects(failing.saveDataModel(APP, OWNER, next, { expectedVersion: 2 }));
        assert.deepEqual(kept, [], 'a rolled back save leaves no acknowledgement behind');
        const saved = await saveDataModel(APP, OWNER, next, { expectedVersion: 2 });
        assert.equal(saved.ok, true);
        assert.deepEqual(kept, [3], 'kept once, with the save committed');
    } finally {
        setModelSaveGate(null);
    }
});
