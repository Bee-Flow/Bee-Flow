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

// ── A table stored per month (appStudio/warehouse/monthSave.mts) ─────────────

const SOLD = { id: 'fld_b00012', key: 'sold', name: 'Sold', type: 'date', required: false, unique: false };
const WHAT = plain('fld_b00011', 'what');
/** A raw table of sales and its model table, both with `fields` (the model table's ids differ). */
const sales = (fields) => ({
    modelVersion: 2,
    tables: [
        { id: 'tbl_b00001', key: 'sales_raw', name: 'Sales (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} }, fields: fields.map((f) => ({ ...f, id: f.id.replace('fld_b0001', 'fld_b0000') })) },
        { id: 'tbl_b00002', key: 'sales', name: 'Sales', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} }, recipe: { steps: [{ from: 'tbl_b00001' }], refresh: 'manual' }, fields },
    ],
});

/** In the schema of app `appId`, one transaction. */
async function inApp(appId, fn) {
    await db.query('BEGIN');
    try {
        await db.query(`SET LOCAL search_path = "app_${appId}", pg_temp`);
        return await fn();
    } finally {
        await db.query('COMMIT');
    }
}
const rowsIn = (appId, sql) => inApp(appId, async () => (await db.query(sql)).rows);
const kindOfSales = async (appId) => (await rowsIn(appId, `SELECT relkind::text AS k FROM pg_class WHERE oid = to_regclass('sales')`))[0]?.k;

/** App `appId` with its sales table stored per month (by `sold`) and three rows, as a refresh leaves it. */
async function monthlySales(appId) {
    const { toMonths } = require('../../appStudio/warehouse/monthParts.mts');
    const { swapTableOf } = require('../../appStudio/warehouse/shadowSwap.mts');
    const current = sales([WHAT, SOLD]);
    // What the save asks of running jobs and syncs (tableBusy.mts): none run.
    await pg.exec(`CREATE TABLE IF NOT EXISTS studio_app_table_jobs (app_id TEXT, table_id TEXT, status TEXT, heartbeat_at TIMESTAMPTZ);
        CREATE TABLE IF NOT EXISTS studio_app_connector_sync (app_id TEXT, connector_id TEXT, table_key TEXT, status TEXT, started_at TIMESTAMPTZ);`);
    await db.query('INSERT INTO studio_apps (id, user_id) VALUES ($1, $2)', [appId, OWNER]);
    await engine.applyMigration(OWNER, appId, dataModel.migrationPlan({ tables: [] }, current, { dialect: 'pg' }));
    await db.query('INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1, $2, $3::jsonb, 1)', [appId, OWNER, JSON.stringify(current)]);
    await inApp(appId, async () => {
        await db.query(`INSERT INTO sales (id, what, sold) VALUES ('s1', 'saddle', '2026-01-04'), ('s2', 'pedal', '2026-03-09'), ('s3', 'bell', NULL)`);
        let n = 0;
        const run = async (sql, params = []) => ({ ...(await db.query(sql.replace(/\?/g, () => `$${++n}`), params)), changes: n = 0 });
        await toMonths(run, swapTableOf(current.tables[1]), 'sales', 'live', { key: 'sold', type: 'date' });
        await db.query('CREATE INDEX "pk_tbl_b00002" ON sales ("id")');
    });
    assert.equal(await kindOfSales(appId), 'p', 'stored per month before the save');
}

test('a save that removes or retypes the date a table is stored per month by puts it back to plain, rows and indexes kept', async () => {
    for (const [appId, fields, opts] of [['save2', [WHAT], {}], ['save3', [WHAT, { ...SOLD, type: 'datetime' }], {}]]) {
        await monthlySales(appId);
        const saved = await saveDataModel(appId, OWNER, sales(fields), { expectedVersion: 1, ...opts });
        assert.equal(saved.ok, true, `${appId}: ${JSON.stringify(saved).slice(0, 300)}`);
        assert.equal(await kindOfSales(appId), 'r', `${appId}: plain after the save`);
        assert.deepEqual((await rowsIn(appId, 'SELECT id, what FROM sales ORDER BY id')).map((r) => `${r.id}:${r.what}`), ['s1:saddle', 's2:pedal', 's3:bell']);
        assert.equal((await rowsIn(appId, `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'pk_tbl_b00002'`)).length, 1, 'its indexes come along');
    }
});

test('a save that only renames the date keeps the table stored per month', async () => {
    await monthlySales('save4');
    const saved = await saveDataModel('save4', OWNER, sales([WHAT, { ...SOLD, key: 'sold_on' }]), { expectedVersion: 1 });
    assert.equal(saved.ok, true);
    assert.equal(await kindOfSales('save4'), 'p');
    assert.equal((await rowsIn('save4', 'SELECT count(*)::int AS n FROM sales WHERE sold_on IS NOT NULL'))[0].n, 2);
});
