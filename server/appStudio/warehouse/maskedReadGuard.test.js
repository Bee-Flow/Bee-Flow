'use strict';

/**
 * A person's value reaches the AI model as a profile only, wherever it is read from: a lookup, a
 * rollup, a computed field or a derive target that carries it is masked as the person column it
 * comes from, and a filter, sort, search or group on such a column is refused with a sentence that
 * says why. A builder's turn reads no row a source loaded.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/maskedReadGuard.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { applyToolCall } = require('../builderTools');
const studioAppStore = require('../../stores/studioAppStore');
const dataReadRunner = require('../dataReadRunner');
const { applyQueryMeasures, applyUpsertMeasure } = require('../builderTools/measureTools.mts');
const { readModelOf } = require('../builderTools/builderTurnRights.mts');
const { personalFieldsOf } = require('./personalKeys.mts');
const { tableReadRefusal, descriptorReadRefusal, measureQueryRefusal } = require('./maskedReadGuard.mts');
const { toolWorld, RAW_ID } = require('./warehouseTools.testkit');

const MEMBERS = {
    id: 'tbl_mem001', key: 'members', name: 'Members', subjectFields: ['email'],
    fields: [
        { id: 'fld_memail', key: 'email', name: 'E-mail', type: 'text' },
        { id: 'fld_mclub1', key: 'club', name: 'Club', type: 'relation', relation: { table: 'tbl_club01' } },
        { id: 'fld_mnote1', key: 'note', name: 'Note', type: 'text' },
        { id: 'fld_mcity1', key: 'city', name: 'City', type: 'text' },
        { id: 'fld_mlower', key: 'email_lower', name: 'E-mail (lower)', type: 'computed', computed: { expr: 'lower(email)', stored: true } },
        { id: 'fld_mhint1', key: 'contact_hint', name: 'Hint', type: 'text' },
    ],
    derive: [{ id: 'dr_mem001', kind: 'formula', from: 'note', targets: ['contact_hint'], formula: '{ contact_hint: row.email }' }],
};
const CLUBS = {
    id: 'tbl_club01', key: 'clubs', name: 'Clubs',
    fields: [
        { id: 'fld_cname1', key: 'name', name: 'Name', type: 'text' },
        { id: 'fld_clast1', key: 'last_email', name: 'Last e-mail', type: 'rollup', rollup: { table: MEMBERS.id, relation: 'club', fn: 'max', field: 'email' } },
        { id: 'fld_ccount', key: 'member_count', name: 'Members', type: 'rollup', rollup: { table: MEMBERS.id, relation: 'club', fn: 'count' } },
    ],
};
const ORDERS = {
    id: 'tbl_ord002', key: 'orders', name: 'Orders',
    fields: [
        { id: 'fld_omemb1', key: 'member', name: 'Member', type: 'relation', relation: { table: MEMBERS.id } },
        { id: 'fld_omail1', key: 'member_email', name: 'Member e-mail', type: 'lookup', lookup: { relation: 'member', field: 'email' } },
        { id: 'fld_olow1', key: 'member_lower', name: 'Member e-mail (lower)', type: 'lookup', lookup: { relation: 'member', field: 'email_lower' } },
        { id: 'fld_ocont2', key: 'contact', name: 'Contact', type: 'relation', relation: { table: RAW_ID } },
        { id: 'fld_ocmail', key: 'contact_email', name: 'Contact e-mail', type: 'lookup', lookup: { relation: 'contact', field: 'email' } },
        { id: 'fld_ototl2', key: 'total', name: 'Total', type: 'number' },
    ],
};
const MEASURES = [
    { id: 'msr_ord001', key: 'order_total', name: 'Order total', table: ORDERS.id, agg: { fn: 'sum', field: 'total' } },
];

function world(t, o = {}) {
    const { draft } = toolWorld();
    draft.dataModel.tables.push(MEMBERS, CLUBS, ORDERS);
    draft.dataModel.measures = MEASURES;
    if (o.builder) Object.assign(draft, { buildRole: 'builder', actorId: 'builder-1' });
    const was = studioAppStore.getStudioApp;
    studioAppStore.getStudioApp = async () => ({ id: draft.appId, userId: draft.userId });
    t.after(() => { studioAppStore.getStudioApp = was; });
    return draft;
}

test('a field that carries a person\'s value counts as the person column it comes from', (t) => {
    const model = world(t).dataModel;
    assert.deepEqual(Object.keys(personalFieldsOf(model, MEMBERS)).sort(), ['contact_hint', 'email', 'email_lower'], 'computed and derive target on the row');
    assert.deepEqual(Object.keys(personalFieldsOf(model, CLUBS)), ['last_email'], 'a max over a person column; a count is not one');
    assert.deepEqual(Object.keys(personalFieldsOf(model, ORDERS)).sort(), ['contact_email', 'member_email', 'member_lower'], 'lookups, into an app table and a raw table, and of a derived field');
});

test('app_query_data masks a lookup, a rollup and a computed field of a person\'s value', async (t) => {
    const draft = world(t);
    t.mock.method(dataReadRunner, 'runRecordList', async (_ctx, table) => ({
        records: table.id === ORDERS.id
            ? [{ id: 'o1', member: 'm1', member_email: 'ann@example.test', member_lower: 'ann@example.test', contact_email: 'raw@example.test', total: 5 }]
            : [{ id: 'c1', name: 'North', last_email: 'zoe@example.test', member_count: 3 }],
    }));
    const orders = await applyToolCall('app_query_data', { tableId: ORDERS.id }, draft);
    assert.ifError(orders.error);
    assert.doesNotMatch(JSON.stringify(orders.rows), /example\.test/);
    assert.equal(orders.rows[0].total, 5);
    assert.deepEqual(orders.personalColumns.map((c) => c.key).sort(), ['contact_email', 'member_email', 'member_lower']);
    const clubs = await applyToolCall('app_query_data', { tableId: CLUBS.id }, draft);
    assert.doesNotMatch(JSON.stringify(clubs.rows), /zoe/);
    assert.equal(clubs.rows[0].member_count, 3);
});

test('a filter, sort or search on a masked column is refused before any row is read, with the reason', async (t) => {
    const draft = world(t);
    let reads = 0;
    t.mock.method(dataReadRunner, 'runRecordList', async () => { reads += 1; return { records: [] }; });
    const asks = [
        { tableId: MEMBERS.id, filter: [{ field: 'email', op: 'eq', value: 'ann@example.test' }] },
        { tableId: MEMBERS.id, filter: [{ any: [{ field: 'contact_hint', op: 'contains', value: 'ann' }] }] },
        { tableId: MEMBERS.id, sort: { field: 'email_lower', dir: 'asc' } },
        { tableId: MEMBERS.id, search: { value: 'ann', fields: ['city', 'email'] } },
        { tableId: ORDERS.id, filter: [{ field: 'member.email', op: 'eq', value: 'ann@example.test' }] },
    ];
    for (const args of asks) {
        const answer = await applyToolCall('app_query_data', args, draft);
        assert.equal(answer.code, 'masked_column', JSON.stringify(args));
        assert.match(answer.error, /personal data.*profile only.*would tell its values/);
    }
    assert.equal(reads, 0);
    const city = await applyToolCall('app_query_data', { tableId: MEMBERS.id, filter: [{ field: 'city', op: 'eq', value: 'Utrecht' }], sort: { field: 'city', dir: 'asc' } }, draft);
    assert.ifError(city.error);
});

test('a table whose values the owner let through refuses nothing of its own', async (t) => {
    const draft = world(t);
    const optedIn = async () => new Set([MEMBERS.id]);
    assert.equal(await tableReadRefusal(draft, draft.dataModel, MEMBERS, { filter: [{ field: 'email', op: 'eq', value: 'x' }] }, { optedIn }), null);
    assert.ok(await tableReadRefusal(draft, draft.dataModel, MEMBERS, { filter: [{ field: 'email', op: 'eq', value: 'x' }] }, { optedIn: async () => new Set() }));
});

test('a dataset that filters, groups or picks a value of a masked column is refused; a count is not', async (t) => {
    const draft = world(t);
    const none = { optedIn: async () => new Set() };
    const refused = (d) => descriptorReadRefusal(draft, draft.dataModel, MEMBERS, d, none);
    assert.equal((await refused({ groupBy: [{ field: 'email' }], aggregates: [{ fn: 'count', as: 'n' }] })).code, 'masked_column');
    assert.equal((await refused({ aggregates: [{ fn: 'max', field: 'email_lower', as: 'm' }] })).code, 'masked_column');
    assert.equal((await refused({ filters: [{ field: 'email', op: 'eq', value: { param: 'who' } }], aggregates: [{ fn: 'count', as: 'n' }] })).code, 'masked_column');
    assert.equal(await refused({ groupBy: [{ field: 'city' }], aggregates: [{ fn: 'count_distinct', field: 'email', as: 'people' }] }), null);
    const viaRelation = await descriptorReadRefusal(draft, draft.dataModel, ORDERS, { groupBy: [{ field: 'member', relatedField: 'email' }], aggregates: [{ fn: 'sum', field: 'total', as: 't' }] }, none);
    assert.equal(viaRelation.code, 'masked_column');
});

test('a measure query on a masked path is refused, and so is a measure that aggregates a person\'s value', async (t) => {
    const draft = world(t);
    let reads = 0;
    const deps = { read: async () => { reads += 1; return { columns: [], rows: [] }; } };
    const byPerson = await applyQueryMeasures(draft, { measures: ['order_total'], by: [{ path: 'member.email' }] }, deps);
    assert.equal(byPerson.code, 'masked_column');
    const filtered = await applyQueryMeasures(draft, { measures: ['order_total'], filters: [{ path: 'member.email', op: 'eq', value: 'ann@example.test' }] }, deps);
    assert.equal(filtered.code, 'masked_column');
    assert.equal(reads, 0);
    assert.equal(measureQueryRefusal(draft.dataModel, { measures: ['order_total'], by: [{ path: 'member.city' }] }), null);
    // The screen filters of a report (`context`) are held to the same rule; no assistant tool reaches measureValues or measureRows (they are batch reads of a running app).
    assert.equal(measureQueryRefusal(draft.dataModel, { measures: ['order_total'], context: [{ path: 'member.email', op: 'eq', value: 'ann@example.test' }] }).code, 'masked_column');
    assert.equal(measureQueryRefusal(draft.dataModel, { measures: ['order_total'], context: [{ path: 'member.city', op: 'eq', value: 'x' }] }), null);
    draft.dataModel.tables.push({ id: 'tbl_pat001', key: 'patients', name: 'Patients', subjectFields: ['born'], fields: [{ id: 'fld_pborn1', key: 'born', name: 'Born', type: 'date' }] });
    const persist = async () => { throw new Error('nothing is saved'); };
    const latest = await applyUpsertMeasure(draft, { measure: { key: 'latest_birth', table: 'tbl_pat001', agg: { fn: 'max', field: 'born' } } }, { persist, engine: async () => null });
    assert.equal(latest.code, 'masked_column');
    const counted = await applyUpsertMeasure(draft, { measure: { key: 'patients_n', table: 'tbl_pat001', agg: { fn: 'count' } } }, { persist: async () => ({ error: 'stub: not saved' }), engine: async () => null });
    assert.equal(counted.error, 'stub: not saved', 'a count over the table goes on to the save');
});

test('a builder\'s turn reads no row a source loaded: the raw table, and a lookup into it', async (t) => {
    const draft = world(t, { builder: true });
    const contexts = [];
    t.mock.method(dataReadRunner, 'runRecordList', async (ctx) => { contexts.push(ctx); return { records: [] }; });
    const raw = await applyToolCall('app_query_data', { tableId: RAW_ID }, draft);
    assert.equal(raw.code, 'owner_only');
    assert.match(raw.error, /owner of the app reads the rows a source loaded/);
    assert.equal(contexts.length, 0);
    const orders = await applyToolCall('app_query_data', { tableId: ORDERS.id }, draft);
    assert.ifError(orders.error);
    assert.ok(!contexts[0].model.tables.some((tb) => tb.id === RAW_ID), 'the read runs on the model without the raw table, so its lookup reads null');
    const byKey = await applyToolCall('app_query_data', { tableId: 'contacts_raw', filter: [{ field: 'amount', op: 'gt', value: 1 }] }, draft);
    assert.equal(byKey.code, 'owner_only', 'by key too');
    assert.ok(draft.dataModel.tables.some((tb) => tb.id === RAW_ID), 'the turn\'s own model keeps the raw table, so a save does not remove it');
});

test('the owner\'s turn reads its raw table as before', async (t) => {
    const draft = world(t);
    t.mock.method(dataReadRunner, 'runRecordList', async () => ({ records: [{ id: 'r1', ext_id: 'k1', email: 'p1@example.test', amount: 1 }] }));
    const raw = await applyToolCall('app_query_data', { tableId: RAW_ID }, draft);
    assert.ifError(raw.error);
    assert.equal(raw.rows[0].amount, 1);
    assert.equal(readModelOf(draft), draft.dataModel);
});
