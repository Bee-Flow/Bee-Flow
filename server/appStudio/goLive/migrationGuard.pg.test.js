/**
 * The guard around a data model save on a real Postgres (PGlite, the real per-app engine): a
 * removed column or table goes into a restore point first, a restore puts the values back, a
 * migration that loses rows without a planned removal is rolled back with `migration_row_loss`,
 * an erased source key leaves the restore point, so do a deleted record, an emptied table and a person
 * erased from a removed raw table, a point counts in the quota, and expired points are purged.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/migrationGuard.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { pgliteModelGuard } = require('../../testUtils/pgliteModelGuard');
const { restoreFieldPlan, restoreTablePlan, purgeRestorePoints } = require('./restorePoints.mts');
const { eraseFromRemovedTable } = require('./restoreErase.mts');
const points = require('../../stores/studioAppData/restorePointStore.mts');
const { eraseKeysIn } = require('../warehouse/erase.mts');
const { ensureHiddenTables } = require('../warehouse/hiddenTables.mts');

const kit = pgliteModelGuard();
const OWNER = 'owner-g';
const field = (id, key, type = 'text') => ({ id, key, name: key, type, required: false, unique: false });
const NAME = field('fld_g00001', 'name');
const NOTE = field('fld_g00002', 'note');
const QTY = field('fld_g00003', 'qty', 'number');
const ORDERS = (fields) => ({ id: 'tbl_g00001', key: 'orders', name: 'Orders', fields });
const LOG = { id: 'tbl_g00002', key: 'log', name: 'Log', fields: [field('fld_g00004', 'line')] };
const model = (...tables) => ({ modelVersion: 1, tables });

/**
 * An erase by a person's value also reaches the copies in the core database that keep values without
 * the source key (the test data and kept reports of the app's tests, ./testErase.mts): for the length
 * of such a test the core database is one PGlite of its own, its stores made by their first use.
 */
let corePg = null;
function coreDatabase(t) {
    corePg ??= require('../../testUtils/pgliteTemplate').newPglite();
    const core = require('../../testUtils/pglitePool').usePglitePool(corePg);
    t.after(() => core.restore());
}
after(async () => { await corePg?.close(); });

const modelOf = async (appId) => (await kit.query('SELECT model FROM studio_app_data_meta WHERE app_id = $1', [appId])).rows[0].model;
const versionOf = async (appId) => (await kit.query('SELECT model_version FROM studio_app_data_meta WHERE app_id = $1', [appId])).rows[0].model_version;

before(async () => {
    await kit.init();
    await kit.app('g1', OWNER, model(ORDERS([NAME, NOTE, QTY]), LOG));
    await kit.inSchema('g1', `INSERT INTO orders (id, name, note, qty) VALUES ('o1', 'a', 'first', 1), ('o2', 'b', NULL, 2), ('o3', 'c', 'third', 3)`);
    await kit.inSchema('g1', `INSERT INTO log (id, line) VALUES ('l1', 'x'), ('l2', 'y')`);
});
after(kit.close);

test('a removed column goes into a restore point first, and comes back with its values', async () => {
    const saved = await kit.save('g1', OWNER, model(ORDERS([NAME, QTY]), LOG), { expectedVersion: 1 });
    assert.equal(saved.ok, true);
    assert.deepEqual(saved.restorePoints.map((p) => [p.kind, p.table, p.fields, p.rows]), [['fields', 'orders', ['note'], 2]], 'only rows with a value are kept');
    const cols = (await kit.inSchema('g1', `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'orders'`)).map((r) => r.column_name);
    assert.equal(cols.includes('note'), false, 'the column itself is gone');
    const point = await points.pointOfField(kit.client, 'g1', 'tbl_g00001', 'fld_g00002');
    assert.ok(point && point.expiresAt, 'kept for the configured days');
    const days = (Date.parse(point.expiresAt) - Date.parse(point.createdAt)) / 86400000;
    assert.ok(Math.abs(days - 30) < 0.01, 'thirty days by default');

    const plan = restoreFieldPlan(await modelOf('g1'), point, 'tbl_g00001', 'fld_g00002');
    const back = await kit.save('g1', OWNER, plan.model, { expectedVersion: await versionOf('g1'), restore: plan.restore });
    assert.equal(back.ok, true);
    assert.equal(back.restored, 2);
    assert.deepEqual((await modelOf('g1')).tables[0].fields.map((f) => f.id), [NAME.id, NOTE.id, QTY.id], 'the field is back at the place it had');
    assert.equal(Object.hasOwn((await modelOf('g1')).tables[0].fields[1], 'position'), false, 'the place it had is not part of the field');
    assert.deepEqual((await kit.inSchema('g1', 'SELECT id, note FROM orders ORDER BY id')).map((r) => [r.id, r.note]), [['o1', 'first'], ['o2', null], ['o3', 'third']]);
    assert.equal(await points.pointOfField(kit.client, 'g1', 'tbl_g00001', 'fld_g00002'), null, 'the point is used up');
    assert.deepEqual(await kit.inSchema('g1', 'SELECT * FROM "_bf_removed_tbl_g00001"'), [], 'its rows left the restore table');
});

test('a restore is refused while another field holds the key, or when the point is gone', async () => {
    const saved = await kit.save('g1', OWNER, model(ORDERS([NAME, QTY]), LOG), { expectedVersion: await versionOf('g1') });
    assert.equal(saved.ok, true);
    const point = await points.pointOfField(kit.client, 'g1', 'tbl_g00001', 'fld_g00002');
    const taken = restoreFieldPlan(model(ORDERS([NAME, QTY, field('fld_g00009', 'note')]), LOG), point, 'tbl_g00001', 'fld_g00002');
    assert.equal(taken.refused.code, 'restore_key_taken');
    assert.equal(restoreFieldPlan(await modelOf('g1'), null, 'tbl_g00001', 'fld_g00002').refused.code, 'restore_point_not_found');
});

test('a saved restore point cannot bring back a value that violates a later rule', async () => {
    const { model: base, totalWithTests, parent } = require('../../stores/lib/businessRules/rules.testkit');
    const id = 'protected';
    const save = (next, expectedVersion, options = {}) => kit.save(id, OWNER, next, { expectedVersion, goLive: { actorId: OWNER }, ...options });
    await kit.app(id, OWNER, base);
    await kit.inSchema(id, "INSERT INTO tasks (id, amount) VALUES ('old', 11)");
    const without = structuredClone(base);
    const amount = parent.fields.find(f => f.key === 'amount');
    without.tables[0].fields = parent.fields.filter(f => f !== amount);
    assert.equal((await save(without, 1)).ok, true);
    const point = () => points.pointOfField(kit.client, id, parent.id, amount.id);
    const plan = restoreFieldPlan(await modelOf(id), await point(), parent.id, amount.id);
    // Reintroduce the field with a new amount before trying to restore the stale value.
    const draft = { ...base, businessRules: { active: [], draft: [totalWithTests] } };
    assert.equal((await save(draft, 2)).ok, true);
    await kit.inSchema(id, 'UPDATE tasks SET amount=1');
    assert.equal((await save(await modelOf(id), 3, { activateBusinessRules: true })).ok, true);
    await assert.rejects(save(await modelOf(id), 4, { restore: plan.restore }), { code: 'business_rule' });
    assert.equal(await versionOf(id), 4);
    assert.equal((await kit.inSchema(id, 'SELECT amount FROM tasks'))[0].amount, 1);
    assert.ok(await point(), 'the rejected restore did not consume the point');
});

test('values a type change clears are kept like a removed field, and come back with the old type', async () => {
    const CODE = field('fld_g00031', 'code');
    const ITEMS = (code) => ({ id: 'tbl_g00031', key: 'items', name: 'Items', fields: [field('fld_g00032', 'label'), code] });
    await kit.app('g5', OWNER, model(ITEMS(CODE)));
    await kit.inSchema('g5', `INSERT INTO items (id, label, code) VALUES ('i1', 'a', 'x1'), ('i2', 'b', '12'), ('i3', 'c', 'x3'), ('i4', 'd', NULL)`);
    const saved = await kit.save('g5', OWNER, model(ITEMS({ ...CODE, type: 'number' })), { expectedVersion: 1, convertTypes: true, onUnconvertible: 'clear' });
    assert.equal(saved.ok, true);
    assert.deepEqual(saved.restorePoints.map((p) => [p.kind, p.fields, p.rows, p.cleared]), [['fields', ['code'], 2, true]], 'the two values that did not fit, nothing else');
    assert.deepEqual((await kit.inSchema('g5', 'SELECT id, code FROM items ORDER BY id')).map((r) => [r.id, r.code === null ? null : Number(r.code)]), [['i1', null], ['i2', 12], ['i3', null], ['i4', null]]);
    const point = await points.pointOfField(kit.client, 'g5', 'tbl_g00031', 'fld_g00031');
    assert.ok(point.expiresAt, 'kept as long as a removed field');
    // Somebody fills one of the cleared cells meanwhile: that value stays.
    await kit.inSchema('g5', `UPDATE items SET code = 7 WHERE id = 'i3'`);
    const plan = restoreFieldPlan(await modelOf('g5'), point, 'tbl_g00031', 'fld_g00031');
    assert.equal(plan.model.tables[0].fields[1].type, 'text', 'the field goes back to the type its values had');
    const back = await kit.save('g5', OWNER, plan.model, { expectedVersion: await versionOf('g5'), convertTypes: true, restore: plan.restore });
    assert.equal(back.ok, true);
    assert.equal(back.restored, 1);
    assert.deepEqual((await kit.inSchema('g5', 'SELECT id, code FROM items ORDER BY id')).map((r) => [r.id, r.code]), [['i1', 'x1'], ['i2', '12'], ['i3', '7'], ['i4', null]]);
    assert.equal(await points.pointOfField(kit.client, 'g5', 'tbl_g00031', 'fld_g00031'), null, 'the point is used up');
});

test('a type change whose values all fit keeps no restore point', async () => {
    const N = field('fld_g00041', 'n');
    const NUMS = (f) => ({ id: 'tbl_g00041', key: 'nums', name: 'Nums', fields: [f] });
    await kit.app('g6', OWNER, model(NUMS(N)));
    await kit.inSchema('g6', `INSERT INTO nums (id, n) VALUES ('n1', '1'), ('n2', ' 2 ')`);
    const saved = await kit.save('g6', OWNER, model(NUMS({ ...N, type: 'number' })), { expectedVersion: 1, convertTypes: true, onUnconvertible: 'clear' });
    assert.equal(saved.ok, true);
    assert.deepEqual(saved.restorePoints ?? [], []);
});

test('a type change that converts nothing (the model only) clears nothing and keeps no restore point', async () => {
    const C = field('fld_g00051', 'c');
    const T = (f) => ({ id: 'tbl_g00051', key: 'model_only', name: 'Model only', fields: [f] });
    await kit.app('g7', OWNER, model(T(C)));
    await kit.inSchema('g7', `INSERT INTO model_only (id, c) VALUES ('m1', 'x1')`);
    const saved = await kit.save('g7', OWNER, model(T({ ...C, type: 'number' })), { expectedVersion: 1 });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.deepEqual(saved.restorePoints ?? [], [], 'nothing was cleared, so nothing is offered back');
    assert.equal(await points.pointOfField(kit.client, 'g7', 'tbl_g00051', 'fld_g00051'), null);
});

test('two clearing changes of one field: each restore point puts back its own values, and says the type they did not fit', async () => {
    const { restoreRemoval } = require('./restoreRemoval.mts');
    const V = field('fld_g00061', 'v');
    const T = (f) => ({ id: 'tbl_g00061', key: 'twice', name: 'Twice', fields: [f] });
    const app = { id: 'g8', userId: OWNER };
    await kit.app('g8', OWNER, model(T(V)));
    await kit.inSchema('g8', `INSERT INTO twice (id, v) VALUES ('t1', 'abc'), ('t2', '1.5'), ('t3', '2')`);
    const clear = { convertTypes: true, onUnconvertible: 'clear' };
    assert.equal((await kit.save('g8', OWNER, model(T({ ...V, type: 'number' })), { expectedVersion: 1, ...clear })).ok, true);
    const whole = { ...V, type: 'number', subtype: 'integer' };
    assert.equal((await kit.save('g8', OWNER, model(T(whole)), { expectedVersion: 2, ...clear })).ok, true);
    const open = await points.listOpenPoints(kit.client, 'g8', 'tbl_g00061');
    assert.deepEqual(open.map((p) => p.fields[0].clearedTo), ['integer', 'number'], 'the second point names a whole number, not a number');
    const first = open[1];
    const deps = { db: () => kit.client, points, getModel: async () => ({ model: await modelOf('g8'), modelVersion: await versionOf('g8') }), save: (a, m, o) => kit.save(a.id, a.userId, m, o) };
    const out = await restoreRemoval(app, { tableId: 'tbl_g00061', fieldId: 'fld_g00061', pointId: first.id, actorId: OWNER }, deps);
    assert.equal(out.restored, 1, 'the value of the first point, not the newest one');
    assert.deepEqual((await kit.inSchema('g8', 'SELECT id, v FROM twice ORDER BY id')).map((r) => [r.id, r.v]), [['t1', 'abc'], ['t2', null], ['t3', '2']]);
    assert.equal((await points.listOpenPoints(kit.client, 'g8', 'tbl_g00061')).length, 1, 'the other point is still open');
});

test('a removed table goes into a restore point and comes back whole', async () => {
    const saved = await kit.save('g1', OWNER, model(ORDERS([NAME, QTY])), { expectedVersion: await versionOf('g1') });
    assert.equal(saved.ok, true);
    assert.deepEqual(saved.restorePoints.map((p) => [p.kind, p.table, p.rows]), [['table', 'log', 2]]);
    const point = await points.pointOfTable(kit.client, 'g1', 'tbl_g00002');
    const plan = restoreTablePlan(await modelOf('g1'), point);
    const back = await kit.save('g1', OWNER, plan.model, { expectedVersion: await versionOf('g1'), restore: plan.restore });
    assert.equal(back.ok, true);
    assert.deepEqual((await kit.inSchema('g1', 'SELECT id, line FROM log ORDER BY id')).map((r) => [r.id, r.line]), [['l1', 'x'], ['l2', 'y']]);
});

test('a migration that loses rows without a planned removal is rolled back with migration_row_loss', async () => {
    const version = await versionOf('g1');
    const lossy = kit.saverWith({
        applyMigration: async (ownerId, appId, plan, opts) => {
            const out = await kit.engine.applyMigration(ownerId, appId, plan, opts);
            await opts.client.query(`DELETE FROM "app_${appId}"."orders" WHERE id = 'o3'`);
            return out;
        },
    });
    const current = await modelOf('g1');
    const next = { ...current, tables: current.tables.map((t) => (t.key === 'orders' ? { ...t, fields: t.fields.map((f) => (f.key === 'qty' ? { ...f, type: 'text' } : f)) } : t)) };
    await assert.rejects(lossy('g1', OWNER, next, { expectedVersion: version, convertTypes: true }), (e) => {
        assert.equal(e.code, 'migration_row_loss');
        assert.equal(e.status, 409);
        assert.match(e.message, /"orders" would go from 3 to 2 rows/);
        return true;
    });
    assert.equal(await versionOf('g1'), version, 'nothing was saved');
    assert.equal((await kit.inSchema('g1', 'SELECT COUNT(*)::int AS n FROM orders'))[0].n, 3, 'the row is back');
});

test('an erased source key leaves the restore point of a raw table', async () => {
    const RAW = { id: 'tbl_g00010', key: 'leads', name: 'Leads', layer: 'raw', access: { default: 'owner' }, fields: [field('fld_g00010', 'email'), field('fld_g00011', 'city')] };
    await kit.app('g2', OWNER, model(RAW));
    await kit.inSchema('g2', `INSERT INTO leads (id, "_bf_key", "_bf_hash", "_bf_run", email, city) VALUES ('r1', 'k1', 'h1', 1, 'one@example.test', 'A'), ('r2', 'k2', 'h2', 1, 'two@example.test', 'B')`);
    const saved = await kit.save('g2', OWNER, model({ ...RAW, fields: [RAW.fields[1]] }), { expectedVersion: 1 });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.restorePoints[0].rows, 2);
    await kit.runIn('g2', async (run) => {
        await ensureHiddenTables(run);
        await eraseKeysIn(run, RAW, ['k1']);
    });
    const left = await kit.inSchema('g2', 'SELECT row_key, vals FROM "_bf_removed_tbl_g00010" ORDER BY row_key');
    assert.deepEqual(left.map((r) => r.row_key), ['k2'], 'the erased person is in no restore point');
    assert.equal(JSON.stringify(left).includes('one@example.test'), false);
});

test('a restore point counts in the quota of the app schema, with its bytes', async () => {
    const { familyOf, schemaUsage } = require('../warehouse/quota.mts');
    assert.equal(familyOf('_bf_removed_tbl_g00010'), 'warehouse');
    const usage = await schemaUsage({ id: 'g2', userId: OWNER }, await modelOf('g2'), { query: (o, a, sql, p) => kit.engine.query(o, a, sql, p) });
    const point = usage.tables.find((t) => t.name === '_bf_removed_tbl_g00010');
    assert.ok(point && point.bytes > 0, JSON.stringify(usage.tables));
    assert.equal(point.family, 'warehouse');
    assert.ok(usage.warehouseBytes >= point.bytes, 'its bytes count in the warehouse cap');
});

test('a deleted row and an emptied table leave the restore points of their table, whatever deletes them', async () => {
    // The second test removed "note" again: its point keeps the rows that held a value.
    const rowsOf = async () => (await kit.inSchema('g1', 'SELECT row_id FROM "_bf_removed_tbl_g00001" ORDER BY row_id')).map((r) => r.row_id);
    assert.deepEqual(await rowsOf(), ['o1', 'o3']);
    await kit.inSchema('g1', `DELETE FROM orders WHERE id = 'nobody'`);
    assert.deepEqual(await rowsOf(), ['o1', 'o3'], 'a delete that found nothing leaves the point');
    await kit.inSchema('g1', `DELETE FROM orders WHERE id = 'o1'`);
    assert.deepEqual(await rowsOf(), ['o3'], 'the deleted row is in no restore point');
    await kit.inSchema('g1', 'TRUNCATE orders');
    assert.deepEqual(await rowsOf(), [], 'emptying the table empties its restore rows');
});

test('a person is erased from what a removed raw table left behind', async () => {
    const RAW = { id: 'tbl_g00020', key: 'contacts', name: 'Contacts', layer: 'raw', access: { default: 'owner' }, subjectFields: ['email'], fields: [field('fld_g00020', 'email'), field('fld_g00021', 'city')] };
    const KEEP = { id: 'tbl_g00021', key: 'notes', name: 'Notes', fields: [field('fld_g00022', 'line')] };
    await kit.app('g3', OWNER, model(RAW, KEEP));
    await kit.inSchema('g3', `INSERT INTO contacts (id, "_bf_key", "_bf_hash", "_bf_run", email, city) VALUES ('r1', 'k1', 'h1', 1, 'one@example.test', 'A'), ('r2', 'k2', 'h2', 1, 'two@example.test', 'B'), ('r3', 'k3', 'h3', 1, 'one@example.test', 'C')`);
    const app = { id: 'g3', userId: OWNER, organizationId: null };
    const audits = [];
    const deps = {
        getModel: async () => modelOf('g3'),
        point: (appId, tableId) => points.pointOfTable(kit.client, appId, tableId),
        transaction: (_app, fn) => kit.runIn('g3', fn),
        audit: async (event, target, userId, details) => { audits.push({ event, target, userId, details }); },
    };
    await assert.rejects(eraseFromRemovedTable(app, RAW.id, { subject: 'one@example.test' }, OWNER, deps), (e) => e.code === 'table_not_removed');

    const saved = await kit.save('g3', OWNER, model(KEEP), { expectedVersion: 1 });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    // The kept rows follow the rule of a live table: an e-mail address whatever its capitals.
    const out = await eraseFromRemovedTable(app, RAW.id, { subject: 'One@Example.test' }, OWNER, deps);
    assert.deepEqual(out, { keys: 2, rows: 2, rejects: 0 });
    const left = await kit.inSchema('g3', 'SELECT row_key, vals FROM "_bf_removed_tbl_g00020" ORDER BY row_key');
    assert.deepEqual(left.map((r) => r.row_key), ['k2']);
    assert.equal(JSON.stringify(left).includes('one@example.test'), false, 'the person is in no restore row');
    const suppressed = await kit.inSchema('g3', `SELECT COUNT(*)::int AS n FROM "_bf_suppressed" WHERE table_id = 'tbl_g00020'`);
    assert.equal(suppressed[0].n, 2, 'a restore or a later load does not bring the keys back');
    assert.deepEqual(audits.map((a) => [a.event, a.details.keyCount, a.details.rows]), [['studio_wh_erase', 2, 2]]);
    assert.equal(JSON.stringify(audits).includes('example.test'), false, 'the audit names no value');

    assert.deepEqual(await eraseFromRemovedTable(app, RAW.id, { keys: ['k2'] }, OWNER, deps), { keys: 1, rows: 1, rejects: 0 });
    await assert.rejects(eraseFromRemovedTable(app, 'tbl_g00099', { keys: ['k1'] }, OWNER, deps), (e) => e.code === 'removed_table_not_found');
    await assert.rejects(eraseFromRemovedTable(app, KEEP.id, { keys: ['k1'] }, OWNER, deps), (e) => e.code === 'table_not_removed');
});

test('a person is erased from the kept values of a removed subject column of a raw table that stays', async (t) => {
    coreDatabase(t);
    const { eraseFromTable, subjectPointsOf } = require('../warehouse/warehouseService.mts');
    const RAW = { id: 'tbl_g00030', key: 'leads', name: 'Leads', layer: 'raw', access: { default: 'owner' }, subjectFields: ['email', 'phone'], fields: [field('fld_g00030', 'email'), field('fld_g00031', 'phone')] };
    await kit.app('g4', OWNER, model(RAW));
    await kit.inSchema('g4', `INSERT INTO leads (id, "_bf_key", "_bf_hash", "_bf_run", email, phone) VALUES ('r1', 'k1', 'h1', 1, 'one@example.test', '1'), ('r2', 'k2', 'h2', 1, 'two@example.test', '2')`);
    // The email column goes: its values are kept in a restore point (as a save of the model makes it).
    const { createRestorePoints } = require('./restorePoints.mts');
    await createRestorePoints({ client: kit.client, appId: 'g4', current: model(RAW), next: model({ ...RAW, subjectFields: ['phone'], fields: [RAW.fields[1]] }), modelVersion: 1, actorId: OWNER });
    const open = await points.listOpenPoints(kit.client, 'g4', RAW.id);
    assert.deepEqual(subjectPointsOf(open).map((p) => p.fieldIds), [['fld_g00030']], 'the removed column named a person: its point says so');
    const deps = {
        getModel: async () => modelOf('g4'), transaction: (_app, fn) => kit.runIn('g4', fn),
        afterErase: async () => {}, audit: async () => {}, subjectPoints: async () => subjectPointsOf(open),
    };
    const out = await eraseFromTable({ id: 'g4', userId: OWNER, organizationId: null }, RAW.id, { subject: 'One@Example.test' }, OWNER, deps);
    assert.equal(out.keys, 1);
    const kept = await kit.inSchema('g4', 'SELECT row_key FROM "_bf_removed_tbl_g00030" ORDER BY row_key');
    assert.deepEqual(kept.map((r) => r.row_key), ['k2'], 'the person\'s kept value is gone; the other stays');
    assert.deepEqual((await kit.inSchema('g4', 'SELECT id FROM leads ORDER BY id')).map((r) => r.id), ['r2'], 'and their live row');
});

test('a raw table whose only subject column was removed still erases a person through the column\'s kept values', async (t) => {
    coreDatabase(t);
    const { eraseFromTable, subjectPointsOf } = require('../warehouse/warehouseService.mts');
    const { createRestorePoints } = require('./restorePoints.mts');
    const RAW = { id: 'tbl_g00040', key: 'signups', name: 'Signups', layer: 'raw', access: { default: 'owner' }, subjectFields: ['email'], fields: [field('fld_g00040', 'email'), field('fld_g00041', 'plan')] };
    await kit.app('g9', OWNER, model(RAW));
    await kit.inSchema('g9', `INSERT INTO signups (id, "_bf_key", "_bf_hash", "_bf_run", email, plan) VALUES ('r1', 'k1', 'h1', 1, 'one@example.test', 'a'), ('r2', 'k2', 'h2', 1, 'two@example.test', 'b')`);
    await createRestorePoints({ client: kit.client, appId: 'g9', current: model(RAW), next: model({ ...RAW, subjectFields: [], fields: [RAW.fields[1]] }), modelVersion: 1, actorId: OWNER });
    const open = await points.listOpenPoints(kit.client, 'g9', RAW.id);
    const deps = {
        getModel: async () => model({ ...RAW, subjectFields: [], fields: [RAW.fields[1]] }), transaction: (_app, fn) => kit.runIn('g9', fn),
        afterErase: async () => {}, audit: async () => {}, subjectPoints: async () => subjectPointsOf(open),
    };
    const out = await eraseFromTable({ id: 'g9', userId: OWNER, organizationId: null }, RAW.id, { subject: 'one@example.test' }, OWNER, deps);
    assert.equal(out.keys, 1, 'found through the removed column, not refused for want of subject fields');
    assert.deepEqual((await kit.inSchema('g9', 'SELECT row_key FROM "_bf_removed_tbl_g00040" ORDER BY row_key')).map((r) => r.row_key), ['k2']);
});

test('one app whose purge fails does not hold up the next', async () => {
    const warned = [];
    const removed = [];
    const n = await purgeRestorePoints(50, {
        finished: async () => [{ id: 'p-a', appId: 'gx', ownerId: OWNER, tableId: 'tbl_x' }, { id: 'p-b', appId: 'gy', ownerId: OWNER, tableId: 'tbl_y' }],
        inApp: async (_owner, appId) => { if (appId === 'gx') throw Object.assign(new Error('the value one@example.test broke it'), { code: '57P01' }); },
        remove: async (appId, ids) => { removed.push([appId, ids]); return ids.length; },
        warn: (m) => warned.push(m),
    });
    assert.equal(n, 1);
    assert.deepEqual(removed, [['gy', ['p-b']]]);
    assert.equal(warned.length, 1);
    assert.match(warned[0], /gx.*57P01/);
    assert.equal(warned[0].includes('example.test'), false, 'only the kind of failure is logged');
});

test('points past their time leave the app schema and the core database', async () => {
    await kit.query(`UPDATE studio_app_restore_points SET expires_at = NOW() - INTERVAL '1 day' WHERE app_id = 'g2'`);
    const removed = await purgeRestorePoints(50, {
        finished: (limit) => points.finishedPoints(kit.client, limit),
        inApp: (_owner, appId, fn) => kit.runIn(appId, fn),
        remove: (appId, ids) => points.deletePoints(kit.client, appId, ids),
        warn: () => {},
    });
    assert.ok(removed >= 1);
    assert.deepEqual(await kit.inSchema('g2', `SELECT to_regclass('"_bf_removed_tbl_g00010"') AS t`), [{ t: null }], 'an empty restore table is dropped');
    assert.deepEqual((await kit.query(`SELECT id FROM studio_app_restore_points WHERE app_id = 'g2'`)).rows, []);
});
