// @typecheck
/**
 * A data model save that restructures a table a running job or connector sync writes into is
 * refused with 409 `table_busy` and writes nothing (./tableBusy.mts, ./dataModel.js), against a
 * real Postgres (PGlite behind db.js's pool). An additive change goes ahead, and so does a change
 * to another table, or one while the run has stopped beating.
 *
 * The save runs with a no-op migration (testUtils/pgliteDataModelSaver.js): the per-app engine is
 * not under test, the plan and the refusal before it are.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/tableBusy.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { quotedNames, restructuredTables, busyTables, tableBusyMessage } = require('./tableBusy.mts');
const { pg, close, saveDataModel, init } = require('../../testUtils/pgliteDataModelSaver').pgliteDataModelSaver();

const field = (id, key) => ({ id, key, name: key, type: 'text', required: false, unique: false });
const table = (id, key, fields) => ({ id, key, name: key, icon: null, fields, access: { default: 'app', roles: {}, rowFilters: {} } });
const PEOPLE = table('tbl_aaaaaa', 'people', [field('fld_aaaaa1', 'title'), field('fld_aaaaa2', 'note')]);
const ORDERS = table('tbl_bbbbbb', 'orders', [field('fld_bbbbb1', 'code')]);
const BASE = { modelVersion: 1, tables: [PEOPLE, ORDERS], roles: [], roleMapping: { default: 'app', byGroup: {} } };
const clone = () => /** @type {typeof BASE} */ (structuredClone(BASE));

/** The current model without people's note column: a DROP COLUMN on "people". */
const dropNote = () => { const m = clone(); m.tables[0].fields = m.tables[0].fields.slice(0, 1); return m; };
/** The current model plus an optional column on people: additive. */
const addColumn = () => { const m = clone(); m.tables[0].fields.push(field('fld_aaaaa3', 'extra')); return m; };
/** The current model without orders' code column. */
const dropOrderCode = () => { const m = clone(); m.tables[1].fields = []; return m; };

test.before(async () => {
    await init();
    await pg.query("INSERT INTO studio_apps (id, user_id, name) VALUES ('app-1', 'owner-1', 'A')");
});
test.after(close);

test.beforeEach(async () => {
    await pg.exec('DELETE FROM studio_app_table_jobs; DELETE FROM studio_app_connector_sync; DELETE FROM studio_app_data_meta');
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ('app-1', 'owner-1', $1::jsonb, 4)`, [JSON.stringify(BASE)]);
});

const version = async () => Number((await pg.query("SELECT model_version FROM studio_app_data_meta WHERE app_id = 'app-1'")).rows[0].model_version);
const runningJob = (tableId, secondsAgo = 0) => pg.query(
    `INSERT INTO studio_app_table_jobs (app_id, table_id, kind, status, heartbeat_at) VALUES ('app-1', $1, 'derive', 'running', NOW() - make_interval(secs => $2))`,
    [tableId, secondsAgo],
);
const runningSync = (tableKey, minutesAgo = 0) => pg.query(
    `INSERT INTO studio_app_connector_sync (app_id, connector_id, owner_user_id, status, started_at, table_key, claim_token)
     VALUES ('app-1', 'conn_aaaaaa', 'owner-1', 'running', NOW() - make_interval(mins => $2), $1, 'tok')`,
    [tableKey, minutesAgo],
);
const refusedBusy = (/** @type {any} */ e) => e.status === 409 && e.code === 'table_busy' && /"people"/.test(e.message);

test('a column dropped from a table a running job writes into: 409 table_busy, nothing written', async () => {
    await runningJob(PEOPLE.id);
    await assert.rejects(saveDataModel('app-1', 'owner-1', dropNote()), refusedBusy);
    assert.equal(await version(), 4);
});

test('a column dropped from a table a running sync fills: 409 table_busy, nothing written', async () => {
    await runningSync('people');
    await assert.rejects(saveDataModel('app-1', 'owner-1', dropNote()), refusedBusy);
    assert.equal(await version(), 4);
});

test('an additive change to a busy table goes ahead', async () => {
    await runningJob(PEOPLE.id);
    await runningSync('people');
    const res = await saveDataModel('app-1', 'owner-1', addColumn());
    assert.equal(res.ok, true);
    assert.equal(await version(), 5);
});

test('a change to another table than the busy one goes ahead', async () => {
    await runningJob(PEOPLE.id);
    const res = await saveDataModel('app-1', 'owner-1', dropOrderCode());
    assert.equal(res.ok, true);
});

test('a job or sync that stopped beating does not hold the table', async () => {
    await runningJob(PEOPLE.id, 10 * 60);
    await runningSync('people', 20);
    const res = await saveDataModel('app-1', 'owner-1', dropNote());
    assert.equal(res.ok, true);
});

test('the identifiers of a statement, with doubled quotes', () => {
    assert.deepEqual(quotedNames('ALTER TABLE "people" DROP COLUMN "no""te"'), ['people', 'no"te']);
    assert.deepEqual(quotedNames('SELECT 1'), []);
});

test('only statements that are not additive name a restructured table', () => {
    const statements = [
        'ALTER TABLE "orders" ADD COLUMN "extra" TEXT',
        'CREATE INDEX IF NOT EXISTS "idx_x" ON "orders" ("code")',
        'ALTER TABLE "people" DROP COLUMN "note"',
    ];
    assert.deepEqual(restructuredTables(statements, BASE), ['people']);
    assert.deepEqual(restructuredTables(statements.slice(0, 2), BASE), []);
});

test('a running sync holds its connector\'s table and child tables', async () => {
    const model = { tables: [PEOPLE, ORDERS], connectors: [{ id: 'conn_x', sync: { tableId: PEOPLE.id, children: [{ tableId: ORDERS.id }] } }] };
    const client = {
        query: async (/** @type {string} */ sql) => ({ rows: sql.includes('studio_app_connector_sync') ? [{ connector_id: 'conn_x', table_key: null }] : [] }),
    };
    assert.deepEqual((await busyTables(client, 'app-1', model, ['orders', 'people'])).sort(), ['orders', 'people']);
    assert.deepEqual(await busyTables(client, 'app-1', model, []), [], 'nothing restructured, nothing asked');
});

test('the refusal names the tables', () => {
    assert.match(tableBusyMessage(['people']), /^Table "people" is being filled/);
    assert.match(tableBusyMessage(['a', 'b']), /^Tables "a", "b" are being filled/);
});
