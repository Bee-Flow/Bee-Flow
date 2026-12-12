/**
 * THE ACCESS MATRIX of model tables (modelAccess.mts, core/dataEngine/accessFilter.js,
 * appStudio/dataReadRunner.js roleFor), on the real Postgres app engine (PGlite) over a model table
 * that a refresh filled from a raw table: who reads which rows and columns, through the gate, a list,
 * an aggregate and the assistant's tool.
 *
 *   owner        every row and column of the model table and of the raw table
 *   staff        every row, without the column hidden from it; never the raw table
 *   manager      only the rows its row rule gives, also in a count (no leak through an aggregate)
 *   viewer       a role the table does not name: refused
 *   no role      someone of another organisation, or without a role in the app: refused
 *   public       the role of public visitors: refused, whatever the table says
 *   builder      reads in the designer as the owner does, but a model table under their OWN role
 *                (a builder without one is refused, one with staff reads what staff reads) and a raw
 *                table never; the assistant's app_query_data in a builder's turn alike
 *   writes       nobody writes a row of a model table, the owner neither
 *   the AI       a column derived from a person column (an alias) is masked like the column itself
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelAccess.matrix.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, RAW, SOURCE, OWNER } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { runRefreshJob } = require('./refreshRun.mts');
const dataReadRunner = require('../dataReadRunner');
const rlsGateway = require('../rlsGateway');
const { personalFieldsOf } = require('./personalKeys.mts');
const studioAppDbStore = require('../../stores/studioAppDbStore');
const studioAppStore = require('../../stores/studioAppStore');
const studioAppDataStore = require('../../stores/studioAppDataStore');

const MODEL_TABLE = {
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model',
    recipe: { steps: [{ from: RAW.id }, { derive: { who: "coalesce(email, '-')" } }] },
    fields: [
        { id: 'fld_mm0001', key: 'email', type: 'text', access: { read: ['manager'] } },
        { id: 'fld_mm0002', key: 'amount', type: 'number' },
        { id: 'fld_mm0003', key: 'who', type: 'text' },
    ],
    access: { default: 'role', roles: { staff: { read: 'all' }, manager: { read: 'all' } }, rowFilters: { manager: 'record.amount >= 3' } },
};
const MODEL = { modelVersion: 2, roles: [{ key: 'staff' }, { key: 'manager' }, { key: 'viewer' }], tables: [RAW, MODEL_TABLE], connectors: [SOURCE] };
const wh = useWarehouseApp(test, { model: MODEL });
const members = new Map([['u-staff', 'staff'], ['u-manager', 'manager'], ['u-viewer', 'viewer']]);

function ctxOf(role, o = {}) {
    return { app: wh.app, ownerScope: OWNER, viewerId: o.viewerId || `u-${role}`, model: MODEL, role, viewer: { id: o.viewerId || `u-${role}`, role }, ...o.extra };
}
const read = async (ctx, table = MODEL_TABLE) => {
    dataReadRunner.requireReadableTable(ctx, table.id);
    return (await dataReadRunner.runRecordList(ctx, table, {})).records;
};
const refused = (fn) => assert.rejects(fn, (e) => e.status === 403);

test('(setup) a raw table loaded, a model table refreshed from it; the stores read the app on PGlite', async (t) => {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 6)));
    const deps = {
        getApp: async () => wh.app, getModel: async () => MODEL, transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async () => {}, bumpVersion: async () => {}, wait: async () => {},
    };
    assert.equal((await runRefreshJob({ ...wh.job('9'), kind: 'refresh', tableId: MODEL_TABLE.id }, wh.ctx(), deps)).status, 'done');
    patch(studioAppDbStore, 'query', (ownerId, appId, sql, params) => wh.transaction({ id: appId, userId: ownerId }, (run) => run(sql, params)));
    patch(studioAppStore, 'getStudioApp', async () => wh.app);
    patch(studioAppDataStore, 'getMemberRole', async (_appId, userId) => members.get(userId) || null);
    assert.ok(t);
});
const restores = [];
const patch = (obj, key, impl) => { const was = obj[key]; obj[key] = impl; restores.push(() => { obj[key] = was; }); };
test.after(() => { for (const r of restores) r(); });

test('owner, staff and manager read what the table gives them; the hidden column and other rows stay out', async () => {
    const owner = await read(ctxOf('owner', { viewerId: OWNER }));
    assert.equal(owner.length, 6);
    assert.ok(owner.every((r) => /@example\.test$/.test(r.email)));
    const staff = await read(ctxOf('staff'));
    assert.equal(staff.length, 6);
    assert.ok(staff.every((r) => !('email' in r)), 'email is hidden from staff');
    const manager = await read(ctxOf('manager'));
    assert.deepEqual(manager.map((r) => Number(r.amount)).sort(), [3, 4, 5]);
    const count = async (ctx) => Number((await dataReadRunner.runInlineAggregate(ctx, MODEL_TABLE, { aggregates: [{ fn: 'count', as: 'n' }] })).rows[0].n);
    assert.deepEqual([await count(ctxOf('staff')), await count(ctxOf('manager'))], [6, 3], 'a count folds only the rows the role reads');
    await assert.rejects(dataReadRunner.runInlineAggregate(ctxOf('staff'), MODEL_TABLE, { groupBy: [{ field: 'email' }], aggregates: [{ fn: 'count', as: 'n' }] }), 'no grouping over the hidden column');
});

test('a role the table does not name, no role, and public visitors are refused; the raw table stays the owner\'s', async () => {
    await refused(() => read(ctxOf('viewer')));
    await refused(() => read(ctxOf(null, { viewerId: 'u-other-org' })));
    await refused(() => read(ctxOf('public', { viewerId: 'anon-1' })));
    await refused(() => read(ctxOf('staff'), RAW));
    await refused(() => read(ctxOf('manager'), RAW));
    assert.equal((await read(ctxOf('owner', { viewerId: OWNER }), RAW)).length, 6);
    assert.equal(await rlsGateway.resolveViewerRole(wh.app, 'u-other-org', MODEL), null, 'someone of another organisation has no role here');
});

test('a builder reads a model table under their own role, never the owner\'s, and a raw table never', async () => {
    const designer = (own) => ctxOf('owner', { viewerId: `b-${own}`, extra: { layerRole: own } });
    await refused(() => read(designer(null)));
    await refused(() => read(designer('viewer')));
    await refused(() => read(designer('staff'), RAW));
    const asStaff = await read(designer('staff'));
    assert.equal(asStaff.length, 6);
    assert.ok(asStaff.every((r) => !('email' in r)));
    assert.equal((await read(designer('manager'))).length, 3);
});

test('nobody writes a row of a model table, the owner neither', () => {
    for (const role of ['owner', 'staff', 'manager']) {
        for (const action of ['create', 'update', 'delete']) {
            assert.throws(() => rlsGateway.assertCanWrite(MODEL_TABLE, role, action), (e) => e.status === 403, `${role} ${action}`);
        }
    }
});

test('the assistant in a builder\'s turn reads a model table as the builder\'s role', async () => {
    const { applyQueryData } = require('../builderTools/dataTools');
    const wrap = (actorId) => ({ appId: wh.app.id, userId: OWNER, actorId, buildRole: 'builder', dataModel: MODEL, datasetIds: [] });
    const none = await applyQueryData(wrap('b-none'), { tableId: MODEL_TABLE.id });
    assert.deepEqual(none.rows ?? [], [], 'a builder without a role gets no row');
    const staff = await applyQueryData(wrap('u-staff'), { tableId: MODEL_TABLE.id });
    assert.ok(staff.rows.length > 0, JSON.stringify(staff));
    assert.ok(staff.rows.every((r) => !('email' in r)), 'the column hidden from staff stays hidden');
    const raw = await applyQueryData(wrap('u-staff'), { tableId: RAW.id });
    assert.deepEqual([raw.rows, raw.code], [undefined, 'owner_only'], 'never a raw row in a builder\'s turn');
});

test('a column derived from a person column is masked towards the AI like the column itself', async () => {
    const kinds = personalFieldsOf(MODEL, MODEL_TABLE);
    assert.equal(kinds.who, 'subject', 'the alias of email inherits its kind through the lineage');
    assert.ok(kinds.email, 'email is a person column');
    assert.equal(kinds.amount, undefined);
    const { applyQueryData } = require('../builderTools/dataTools');
    const answer = await applyQueryData({ appId: wh.app.id, userId: OWNER, dataModel: MODEL, datasetIds: [] }, { tableId: MODEL_TABLE.id });
    assert.ok(!JSON.stringify(answer.rows).includes('@example.test'), 'no e-mail address reaches the model, under any column name');
    assert.deepEqual(answer.personalColumns.map((c) => c.key).sort(), ['email', 'who']);
});
