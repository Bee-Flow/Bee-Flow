/**
 * The kept values of a removed column, and the rows of a removed table, follow the rows of the app:
 * whatever deletes a row (a record, a filter, a transaction, a replace, a connector sync in replace
 * mode, the mailbox file import, a plain statement) takes its kept values out of the restore points
 * of its table in the same statement (the triggers of goLive/restorePointRows.mts forgetTriggerDdl).
 * A removed app table's restore points can erase one person, in every point of the table.
 * On PGlite with the real per-app engine and the real model save (its restore points).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/restoreForget.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { pgliteModelGuard } = require('../../testUtils/pgliteModelGuard');
const { useEngineAsAppStore } = require('../../testUtils/linkedEngines.testkit');
const { eraseFromRemovedTable } = require('./restoreErase.mts');
const points = require('../../stores/studioAppData/restorePointStore.mts');

const kit = pgliteModelGuard();
const OWNER = 'owner-rf';
const APP = { id: 'rf1', userId: OWNER, organizationId: null };
const field = (id, key, type = 'text') => ({ id, key, name: key, type, required: false, unique: false });
const NOTE = field('fld_rf0002', 'note');
const ORDERS = (fields) => ({ id: 'tbl_rf0001', key: 'orders', name: 'Orders', fields, access: { default: 'app', roles: {}, rowFilters: {} } });
const BASE = [field('fld_rf0001', 'name'), field('fld_rf0003', 'qty', 'number')];
const EMAIL = field('fld_rf0004', 'email');
const CITY = field('fld_rf0005', 'city');
const PEOPLE = (fields) => ({ id: 'tbl_rf0002', key: 'people', name: 'People', fields });
const model = (...tables) => ({ modelVersion: 1, tables });
const MODEL = model(ORDERS(BASE), PEOPLE([EMAIL, CITY]));
const ctx = { viewerId: OWNER, viewer: { id: OWNER }, role: 'owner', vars: {} };
const kept = async () => (await kit.inSchema('rf1', 'SELECT row_id FROM "_bf_removed_tbl_rf0001" ORDER BY row_id')).map((r) => r.row_id);
const versionOf = async () => (await kit.query(`SELECT model_version FROM studio_app_data_meta WHERE app_id = 'rf1'`)).rows[0].model_version;

let restore = null;
before(async () => {
    await kit.init();
    await kit.app('rf1', OWNER, model(ORDERS([...BASE, NOTE]), PEOPLE([EMAIL, CITY])));
    const orders = Array.from({ length: 9 }, (_, i) => `('o${i + 1}', 'n${i + 1}', ${i + 1}, 'note ${i + 1}')`).join(', ');
    await kit.inSchema('rf1', `INSERT INTO orders (id, name, qty, note) VALUES ${orders}`);
    await kit.inSchema('rf1', `INSERT INTO people (id, email, city) VALUES ('p1', 'one@example.test', 'Utrecht'), ('p2', 'two@example.test', 'Delft')`);
    // "note" is removed: its values go into a restore point, one row per order.
    const saved = await kit.save('rf1', OWNER, MODEL, { expectedVersion: 1 });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    // The record paths run on the same database.
    const swapped = useEngineAsAppStore({
        dialect: 'pg',
        run: async (sql, params) => (await kit.engine.exec(OWNER, 'rf1', sql, params)).changes,
        all: async (sql, params) => (await kit.engine.query(OWNER, 'rf1', sql, params)).rows,
        batch: (statements) => kit.engine.batch(OWNER, 'rf1', statements),
    });
    const dbStore = require('../../stores/studioAppDbStore');
    const realTx = dbStore.transaction;
    dbStore.transaction = (_owner, appId, _opts, fn) => kit.runIn(appId, fn);
    restore = () => { dbStore.transaction = realTx; swapped(); };
});
after(async () => { restore?.(); await kit.close(); });

test('a row deleted by a plain statement leaves the restore point in the same statement, one that stays does not', async () => {
    assert.deepEqual(await kept(), ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8', 'o9']);
    await kit.inSchema('rf1', `DELETE FROM orders WHERE id = 'o9'`);
    assert.deepEqual(await kept(), ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8']);
});

test('a filter-mode delete, a delete in a transaction and a replace leave the restore point too', async () => {
    const { executeDataStep } = require('../actionExecutor/dispatch');
    const bulk = await executeDataStep(APP, MODEL, { kind: 'delete_record', tableId: 'tbl_rf0001', filter: [{ field: 'qty', op: 'lt', value: 3 }], limit: 10 }, ctx);
    assert.equal(bulk.ok, true, JSON.stringify(bulk));
    assert.deepEqual(await kept(), ['o3', 'o4', 'o5', 'o6', 'o7', 'o8'], 'the rows the filter deleted');

    const tx = await executeDataStep(APP, MODEL, { kind: 'transaction', steps: [{ kind: 'delete_record', tableId: 'tbl_rf0001', recordId: { kind: 'static', value: 'o3' } }] }, ctx);
    assert.equal(tx.ok, true, JSON.stringify(tx));
    assert.deepEqual(await kept(), ['o4', 'o5', 'o6', 'o7', 'o8'], 'the row the transaction deleted');

    const { replaceRecordBatch } = require('../actionExecutor/replaceRecords.mts');
    await replaceRecordBatch(APP, MODEL, MODEL.tables[0], [{ name: 'new', qty: 90 }], { viewer: { id: OWNER, role: 'owner' }, filters: [{ field: 'qty', op: 'eq', value: 4 }], limit: 10 });
    assert.deepEqual(await kept(), ['o5', 'o6', 'o7', 'o8'], 'the row the replace took out');
});

test('the mailbox file import and a connector sync in replace mode leave the restore point too', async () => {
    const { deleteOwnRows } = require('../actionExecutor/detailsDeletes.mts');
    assert.equal(await deleteOwnRows(APP, MODEL, MODEL.tables[0], ['o5']), 1);
    assert.deepEqual(await kept(), ['o6', 'o7', 'o8'], 'the row the import took out');

    const { replaceGrain } = require('../connectorSyncWrite.mts');
    const records = require('../actionExecutor/records');
    const { compileDeleteAll } = require('../../core/dataEngine/queryCompiler');
    const { OWNER_ACCESS } = require('../../core/dataEngine/accessFilter');
    const deps = { compileDeleteAll: (t) => compileDeleteAll(t, OWNER_ACCESS), writeRecordBatch: records.writeRecordBatch, setRowCount: async () => {} };
    const out = await replaceGrain(APP, MODEL, MODEL.tables[0], [{ name: 'synced', qty: 1 }], { viewer: { id: OWNER, role: 'owner' }, deps, beat: async () => {} });
    assert.equal(out.inserted, 1);
    assert.deepEqual(await kept(), [], 'every row the sync replaced');
});

test('a person is erased from every point of a removed app table, a column removed before the table included', async () => {
    // City goes first (a point of its own, by field id), then the whole table (a point by column key).
    assert.equal((await kit.save('rf1', OWNER, model(ORDERS(BASE), PEOPLE([EMAIL])), { expectedVersion: await versionOf() })).ok, true);
    assert.equal((await kit.save('rf1', OWNER, model(ORDERS(BASE)), { expectedVersion: await versionOf() })).ok, true);
    const audits = [];
    const eraseDeps = {
        getModel: async () => (await kit.query(`SELECT model FROM studio_app_data_meta WHERE app_id = 'rf1'`)).rows[0].model,
        point: (appId, tableId) => points.pointOfTable(kit.client, appId, tableId),
        transaction: (_app, fn) => kit.runIn('rf1', fn),
        audit: async (event, target, userId, details) => { audits.push({ event, details }); },
    };
    await assert.rejects(eraseFromRemovedTable(APP, 'tbl_rf0002', { subject: 'one@example.test' }, OWNER, eraseDeps), (e) => e.code === 'subject_and_fields');
    await assert.rejects(eraseFromRemovedTable(APP, 'tbl_rf0002', { subject: 'one@example.test', fields: ['salary'] }, OWNER, eraseDeps), (e) => e.code === 'unknown_fields');
    const out = await eraseFromRemovedTable(APP, 'tbl_rf0002', { subject: 'One@Example.test', fields: ['email'] }, OWNER, eraseDeps);
    assert.deepEqual(out, { keys: 0, rows: 2, rejects: 0 }, 'the row of the table and the city kept before it went');
    const left = await kit.inSchema('rf1', 'SELECT row_id, vals FROM "_bf_removed_tbl_rf0002" ORDER BY row_id, point_id');
    assert.deepEqual([...new Set(left.map((r) => r.row_id))], ['p2']);
    assert.equal(JSON.stringify(left).includes('one@example.test') || JSON.stringify(left).includes('Utrecht'), false, 'the person is in no restore row');
    assert.deepEqual(audits.map((a) => [a.event, a.details.rows]), [['studio_wh_erase', 2]]);
    assert.equal(JSON.stringify(audits).includes('example.test'), false, 'the audit names no value');
});
