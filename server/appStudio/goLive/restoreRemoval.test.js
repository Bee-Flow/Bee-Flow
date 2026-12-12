/**
 * "Restore removed field" over fake stores: the save it asks for (the field back, the point to fill
 * from, the version loaded), its refusals, and the list the table panel shows (names and counts).
 * The values going back is in ./migrationGuard.pg.test.js.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/restoreRemoval.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { restoreRemoval, openRestorePoints, pointHolding } = require('./restoreRemoval.mts');

const APP = { id: 'app_1', userId: 'owner' };
const NOTE = { id: 'fld_note', key: 'note', name: 'Note', type: 'text' };
const POINT = {
    id: 'rp_1', appId: 'app_1', tableId: 'tbl_1', tableKey: 'orders', kind: 'fields', fields: [NOTE], tableDef: null,
    rows: 12, modelVersion: 3, createdAt: '2026-12-01T00:00:00.000Z', expiresAt: '2026-12-31T00:00:00.000Z', restoredAt: null,
};

function deps(o = {}) {
    const saves = [];
    return {
        saves,
        db: () => ({}),
        points: {
            pointOfField: async () => (o.point === undefined ? POINT : o.point),
            pointOfTable: async () => null,
            listOpenPoints: async () => [POINT],
        },
        getModel: async () => ({ model: { tables: [{ id: 'tbl_1', key: 'orders', fields: o.fields || [] }] }, modelVersion: 4 }),
        save: async (_app, model, opts) => { saves.push({ model, opts }); return o.saved || { ok: true, version: 5, restored: 12 }; },
    };
}

test('the field goes back on its table, the save fills it from the point', async () => {
    const d = deps();
    assert.deepEqual(await restoreRemoval(APP, { tableId: 'tbl_1', fieldId: 'fld_note', actorId: 'u1' }, d), { version: 5, restored: 12 });
    assert.deepEqual(d.saves[0].model.tables[0].fields, [NOTE]);
    assert.deepEqual(d.saves[0].opts.restore, [{ pointId: 'rp_1', tableId: 'tbl_1', fieldId: 'fld_note' }]);
    assert.equal(d.saves[0].opts.expectedVersion, 4);
});

test('a point past its time, a taken key and a changed model are refused with their codes', async () => {
    await assert.rejects(restoreRemoval(APP, { tableId: 'tbl_1', fieldId: 'fld_note', actorId: 'u1' }, deps({ point: null })), { status: 404, code: 'restore_point_not_found' });
    await assert.rejects(restoreRemoval(APP, { tableId: 'tbl_1', fieldId: 'fld_note', actorId: 'u1' }, deps({ fields: [{ id: 'fld_x', key: 'note' }] })), { status: 409, code: 'restore_key_taken' });
    await assert.rejects(restoreRemoval(APP, { tableId: 'tbl_1', fieldId: 'fld_note', actorId: 'u1' }, deps({ saved: { ok: false, conflict: true } })), { status: 409, code: 'conflict' });
});

test('a refusal carries the sentence as a key, the panel shows it in the person\'s language', async () => {
    await assert.rejects(restoreRemoval(APP, { tableId: 'tbl_1', fieldId: 'fld_note', actorId: 'u1' }, deps({ point: null })), (e) => e.details.msg.key === 'studio_tests.restore_err_field_gone');
    await assert.rejects(restoreRemoval(APP, { tableId: 'tbl_1', fieldId: 'fld_note', actorId: 'u1' }, deps({ saved: { ok: false, conflict: true } })), (e) => e.details.msg.key === 'studio_tests.restore_err_conflict');
    const d = deps();
    const sentenceMsg = { key: 'studio_golive.sentence_blocked' };
    d.save = async () => { throw Object.assign(new Error('Blocked.'), { status: 422, code: 'golive.blocked', expose: true, details: { sentenceMsg } }); };
    await assert.rejects(restoreRemoval(APP, { tableId: 'tbl_1', fieldId: 'fld_note', actorId: 'u1' }, d), (e) => e.code === 'golive.blocked' && e.details.msg === sentenceMsg);
});

test('a whole number is named as its own type in the list (the panel says "Whole number")', async () => {
    const d = deps();
    d.points.listOpenPoints = async () => [{ ...POINT, fields: [{ id: 'fld_q', key: 'qty', name: 'Qty', type: 'number', subtype: 'integer', clearedTo: 'text' }] }];
    const [point] = await openRestorePoints(APP, null, d);
    assert.deepEqual(point.fields, [{ id: 'fld_q', key: 'qty', name: 'Qty', type: 'integer', clearedTo: 'text' }]);
});

test('the list names fields and counts, never a value', async () => {
    assert.deepEqual(await openRestorePoints(APP, null, deps()), [{
        id: 'rp_1', tableId: 'tbl_1', table: 'orders', tableName: 'orders', kind: 'fields', fields: [{ id: 'fld_note', key: 'note', name: 'Note', type: 'text' }],
        rows: 12, createdAt: '2026-12-01T00:00:00.000Z', expiresAt: '2026-12-31T00:00:00.000Z', erase: null,
    }]);
});

test('a removed table is named by its name, and says how a person can be erased from it, an app table too', async () => {
    const d = deps();
    const raw = (subjectFields) => ({ ...POINT, kind: 'table', fields: [], tableDef: { name: 'Imported people', layer: 'raw', subjectFields } });
    const orders = { ...POINT, kind: 'table', fields: [], tableDef: { name: 'Orders', fields: [{ key: 'customer', name: 'Customer', type: 'text' }, { key: 'paid', name: 'Paid', type: 'bool' }] } };
    d.points.listOpenPoints = async () => [raw(['email']), raw([]), orders];
    const list = await openRestorePoints(APP, null, d);
    // A removed app table: a person is found by a value of a field the owner picks, among the fields that hold typed values.
    assert.deepEqual(list.map((p) => [p.tableName, p.erase]), [['Imported people', 'subject'], ['Imported people', 'keys'], ['Orders', 'fields']]);
    assert.deepEqual(list[2].personFields, [{ key: 'customer', name: 'Customer' }]);
    assert.equal('personFields' in list[0], false);
});

test('a field of a removed table is held by the point of its table, so the rollback can name it', async () => {
    const d = deps({ point: null });
    d.points.pointOfTable = async () => ({ ...POINT, kind: 'table', fields: [] });
    assert.equal((await pointHolding('app_1', 'tbl_1', 'fld_note', d)).kind, 'table');
});
