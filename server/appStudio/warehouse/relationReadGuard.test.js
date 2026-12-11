'use strict';

/**
 * app_query_data reads through a relation (expand, a filter or a sort on `<relation>.<field>`):
 * never into a raw table, and an expanded app table loses its person columns.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/relationReadGuard.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { applyToolCall } = require('../builderTools');
const studioAppStore = require('../../stores/studioAppStore');
const dataReadRunner = require('../dataReadRunner');
const { toolWorld, RAW_ID } = require('./warehouseTools.testkit');

const PEOPLE = { id: 'tbl_ppl001', key: 'people', name: 'People', subjectFields: ['email'], fields: [{ id: 'fld_pmail1', key: 'email', name: 'E-mail', type: 'text' }, { id: 'fld_pcity1', key: 'city', name: 'City', type: 'text' }] };
const ORDERS = {
    id: 'tbl_ord001', key: 'orders', name: 'Orders', fields: [
        { id: 'fld_ocont1', key: 'contact', name: 'Contact', type: 'relation', relation: { table: RAW_ID } },
        { id: 'fld_operson', key: 'person', name: 'Person', type: 'relation', relation: { table: PEOPLE.id } },
        { id: 'fld_ototal', key: 'total', name: 'Total', type: 'number' },
    ],
};

function world(t) {
    const { draft } = toolWorld();
    draft.dataModel.tables.push(PEOPLE, ORDERS);
    const was = studioAppStore.getStudioApp;
    studioAppStore.getStudioApp = async () => ({ id: draft.appId, userId: draft.userId });
    t.after(() => { studioAppStore.getStudioApp = was; });
    return draft;
}

test('expand into a raw table is refused before any row is read', async (t) => {
    const draft = world(t);
    let reads = 0;
    t.mock.method(dataReadRunner, 'runRecordList', async () => { reads += 1; return { records: [{ id: 'o1', contact_record: { email: 'p1@example.test' } }] }; });
    const answer = await applyToolCall('app_query_data', { tableId: ORDERS.id, expand: [{ field: 'contact', pick: ['email'] }] }, draft);
    assert.match(String(answer.error), /raw table/);
    assert.equal(reads, 0);
    assert.doesNotMatch(JSON.stringify(answer), /p1@example\.test/);
});

test('a filter or a sort through a relation into a raw table is refused: it would answer about the value', async (t) => {
    const draft = world(t);
    t.mock.method(dataReadRunner, 'runRecordList', async () => ({ records: [] }));
    const viaFilter = await applyToolCall('app_query_data', { tableId: ORDERS.id, filter: [{ any: [{ field: 'contact.email', op: 'eq', value: 'p1@example.test' }] }] }, draft);
    assert.match(String(viaFilter.error), /raw table/);
    const viaSort = await applyToolCall('app_query_data', { tableId: ORDERS.id, sort: { field: 'contact.email', dir: 'asc' } }, draft);
    assert.ok(viaSort.error, 'a sort through the relation is refused or rejected');
});

test('an expanded app table goes without its person columns', async (t) => {
    const draft = world(t);
    t.mock.method(dataReadRunner, 'runRecordList', async () => ({ records: [{ id: 'o1', total: 5, person_record: { email: 'p2@example.test', city: 'Utrecht' } }] }));
    const answer = await applyToolCall('app_query_data', { tableId: ORDERS.id, expand: [{ field: 'person', pick: ['email', 'city'] }] }, draft);
    assert.ifError(answer.error);
    assert.deepEqual(answer.rows[0].person_record, { city: 'Utrecht' });
    assert.match(answer._privacyNote, /person_record\.email/);
});
