/**
 * The proof that a role may read a model table built from app tables (modelRuleProof.mts), through
 * the save (modelTableValidate.mts) and the owner's panel (modelAccess.mts setModelAccess): a role
 * never reads more of a model table than of the app tables under it.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelRuleProof.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { roleProof, unprovenAccess } = require('./modelRuleProof.mts');
const { setModelAccess } = require('./modelAccess.mts');
const { validateDataModel } = require('../dataModel');

const ORDERS = {
    id: 'tbl_ord001', key: 'orders', name: 'Orders',
    access: {
        default: 'role',
        roles: { sales: { read: 'all' }, intern: { read: 'own' }, guest: { read: 'none' }, region_lead: { read: 'all' } },
        rowFilters: { region_lead: "record.region == 'north'" },
    },
    fields: [
        { id: 'fld_a00001', key: 'region', name: 'Region', type: 'text' },
        { id: 'fld_a00002', key: 'total', name: 'Total', type: 'number' },
        { id: 'fld_a00003', key: 'margin', name: 'Margin', type: 'number', access: { read: ['region_lead'] } },
    ],
};
const ROLES = ['sales', 'intern', 'guest', 'region_lead'].map((key) => ({ key, name: key }));
const modelTable = (steps, fields, access = { default: 'role', roles: {}, rowFilters: {} }) => ({
    id: 'tbl_mod001', key: 'order_view', name: 'Order view', layer: 'model', access, recipe: { steps }, fields,
});
const PASS = modelTable([{ from: ORDERS.id }], [{ id: 'fld_b00001', key: 'region', name: 'R', type: 'text' }, { id: 'fld_b00002', key: 'total', name: 'T', type: 'number' }]);
const GROUPED = modelTable(
    [{ from: ORDERS.id }, { group: { by: ['region'], aggregates: { revenue: 'sum(total)' } } }],
    [{ id: 'fld_b00001', key: 'region', name: 'R', type: 'text' }, { id: 'fld_b00003', key: 'revenue', name: 'Rev', type: 'number' }],
);
const RENAMED = modelTable([{ from: ORDERS.id }, { derive: { area: 'region' } }], [{ id: 'fld_b00004', key: 'area', name: 'A', type: 'text' }]);
const MARGIN = modelTable([{ from: ORDERS.id }], [{ id: 'fld_b00005', key: 'margin', name: 'M', type: 'number' }]);
const model = (t) => ({ modelVersion: 2, roles: ROLES, tables: [ORDERS, t] });

test('each role reads no more of the model table than of the app table under it', () => {
    assert.deepEqual(roleProof(model(PASS), PASS, 'sales'), { ok: true, scope: 'all', rule: null });
    assert.match(roleProof(model(PASS), PASS, 'guest').reason, /reads no rows of "Orders"/);
    assert.deepEqual(roleProof(model(PASS), PASS, 'intern'), { ok: true, scope: 'own', rule: null }, 'row by row: own rows stay own rows');
    assert.match(roleProof(model(GROUPED), GROUPED, 'intern').reason, /not those rows one by one/);
    assert.deepEqual(roleProof(model(PASS), PASS, 'region_lead').rule, ORDERS.access.rowFilters.region_lead, 'the row rule comes along');
    assert.deepEqual(roleProof(model(GROUPED), GROUPED, 'region_lead').ok, true, 'region is a group key that passes unchanged');
    assert.match(roleProof(model(RENAMED), RENAMED, 'region_lead').reason, /does not reach the model table unchanged/);
    assert.match(roleProof(model(MARGIN), MARGIN, 'sales').reason, /shows "margin" of "Orders", which this role may not read/);
});

test('a column hidden from a role may not choose the rows either: a filter, a de-duplication, also through a model table under it', () => {
    const fields = [{ id: 'fld_b00001', key: 'region', name: 'R', type: 'text' }];
    const filtered = modelTable([{ from: ORDERS.id }, { filter: { filters: [{ field: 'margin', op: 'gt', value: 30 }] } }], fields);
    assert.match(roleProof(model(filtered), filtered, 'sales').reason, /chosen by "margin" of "Orders", which this role may not read/);
    assert.equal(roleProof(model(filtered), filtered, 'region_lead').ok, true, 'a role that may read the column may have the rows it chooses');
    const deduped = modelTable([{ from: ORDERS.id }, { dedupe: { by: ['region'], latest: 'margin' } }], fields);
    assert.match(roleProof(model(deduped), deduped, 'sales').reason, /chosen by "margin"/);
    const above = { ...modelTable([{ from: filtered.id }], fields), id: 'tbl_mod002', key: 'order_view_2' };
    const chain = { modelVersion: 2, roles: ROLES, tables: [ORDERS, filtered, above] };
    assert.match(roleProof(chain, above, 'sales').reason, /chosen by "margin"/, 'the model table under it chose its rows by the column');
    assert.deepEqual(roleProof(model(PASS), PASS, 'sales').ok, true);
});

test('a save whose model table gives a role more than it may have is refused with the reason', () => {
    const wide = modelTable(PASS.recipe.steps, PASS.fields, { default: 'role', roles: { intern: { read: 'all' }, region_lead: { read: 'all' }, guest: { read: 'all' } }, rowFilters: {} });
    const errors = unprovenAccess(model(wide), wide, 'tables[1]');
    assert.equal(errors.length, 3);
    assert.match(errors.join(' | '), /"guest" cannot read it/);
    assert.match(errors.join(' | '), /"intern" reads only its own rows/);
    assert.match(errors.join(' | '), /"region_lead" keeps the row rule/);
    assert.ok(validateDataModel(model(wide)).errors.some((e) => /"guest" cannot read it/.test(e)));
});

test('the owner\'s panel writes each role as its proof allows, and refuses a role it cannot prove', async () => {
    let saved = null;
    const deps = {
        getModel: async () => model(PASS),
        saveModel: async (_app, m) => { saved = m; return { ok: true }; },
        audit: async () => {},
    };
    const app = { id: 'a1', userId: 'u1' };
    await setModelAccess(app, PASS.id, { roles: ['sales', 'intern', 'region_lead'] }, 'u1', deps);
    const access = saved.tables[1].access;
    assert.deepEqual(access.roles, { sales: { read: 'all' }, intern: { read: 'own' }, region_lead: { read: 'all' } });
    assert.deepEqual(access.rowFilters, { region_lead: ORDERS.access.rowFilters.region_lead });
    assert.deepEqual(validateDataModel(saved).errors, [], 'what the panel writes is what the save proves');
    await assert.rejects(setModelAccess(app, PASS.id, { roles: ['guest'] }, 'u1', deps), (e) => e.status === 400 && e.code === 'role_not_proven');
});
