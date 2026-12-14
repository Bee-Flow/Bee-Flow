'use strict';

/**
 * Rows of a raw table and the AI model (aiRowGate.mts, aiDataPayload.mts): the builder's
 * app_query_data answers them masked (person columns as a profile) and capped at
 * STUDIO_WH_AI_ROWS; a saved dataset over a raw table, app_update_records and an AI step's
 * lookup_table refuse it before anything is read, although the owner they run as may read it.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/aiRowGate.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { canonicalizeDataModel } = require('../dataModel');
const { applyQueryData, applySeedRecords } = require('../builderTools/dataTools');
const { applyUpdateRecords } = require('../builderTools/updateRecordsTool.mts');
const { buildTableLookupTools } = require('../actionExecutor/aiTableLookup.mts');
const { APP_DATA_TOOLS } = require('../builderPrompt/appDataFrame.mts');
const { AI_ROW_READERS } = require('./aiRowGate.mts');
const studioAppStore = require('../../stores/studioAppStore');
const studioAppDbStore = require('../../stores/studioAppDbStore');
const studioAppDataStore = require('../../stores/studioAppDataStore');

const APP = { id: 'app1', userId: 'owner-1' };
const model = canonicalizeDataModel({
    tables: [{
        id: 'tbl_raw001', key: 'contacts_raw', name: 'Contacts (raw)', layer: 'raw', subjectFields: ['email'],
        fields: [{ id: 'fld_extid1', key: 'ext_id', type: 'text' }, { id: 'fld_email1', key: 'email', type: 'text' }, { id: 'fld_phone1', key: 'phone', type: 'text' }],
    }],
    connectors: [{ id: 'conn_contacts', kind: 'rest', load: { target: 'tbl_raw001', strategy: 'full', key: ['ext_id'] } }],
}).model;
const wrap = { appId: APP.id, userId: APP.userId, dataModel: model, datasetIds: [{ id: 'ds_raw' }] };

function stubReads(t, rows) {
    const reads = [];
    const patch = (obj, key, impl) => { const was = obj[key]; obj[key] = impl; t.after(() => { obj[key] = was; }); };
    patch(studioAppStore, 'getStudioApp', async () => APP);
    patch(studioAppDbStore, 'query', async (...a) => { reads.push(a); return { rows }; });
    patch(studioAppDataStore, 'getDataset', async () => ({ id: 'ds_raw', tableId: 'tbl_raw001', descriptor: { tableId: 'tbl_raw001' } }));
    return reads;
}

const person = (i) => ({ id: `r${i}`, ext_id: `k${i}`, email: `p${i}@example.test`, phone: `+31 6 1234 56${String(i).padStart(2, '0')}` });

test('sample inserts and upserts never write a table filled by a load or a refresh', async () => {
    for (const layer of ['raw', 'model']) {
        const table = { ...model.tables[0], layer };
        for (const matchOn of [undefined, ['ext_id']]) {
            const args = { tableId: table.id, records: [{ ext_id: 'sample' }], matchOn };
            const result = await applySeedRecords({ ...wrap, dataModel: { tables: [table] } }, args);
            assert.ok(result.error.includes(`a ${layer} table`));
        }
    }
});

test('app_query_data answers a raw table masked: person columns as a profile, never their values', async (t) => {
    stubReads(t, [person(1), person(2)]);
    for (const args of [{ tableId: 'tbl_raw001' }, { tableId: 'contacts_raw' }]) {
        const answer = await applyQueryData(wrap, args);
        assert.equal(answer.error, undefined, JSON.stringify(answer));
        assert.equal(answer.rows.length, 2);
        assert.deepEqual(answer.rows.map((r) => r.ext_id), ['k1', 'k2'], 'the other columns go as they are');
        const text = JSON.stringify(answer);
        assert.ok(!text.includes('@example.test') && !text.includes('1234'), 'no person value in the answer');
        assert.deepEqual(answer.personalColumns.map((c) => [c.key, c.kind, c.filled]).sort(), [['email', 'subject', 2], ['phone', 'phone', 2]]);
        assert.match(answer._privacyNote, /profile only/);
    }
});

test('app_query_data reads no more rows of a raw table than STUDIO_WH_AI_ROWS', async (t) => {
    const was = process.env.STUDIO_WH_AI_ROWS;
    process.env.STUDIO_WH_AI_ROWS = '3';
    t.after(() => { if (was === undefined) delete process.env.STUDIO_WH_AI_ROWS; else process.env.STUDIO_WH_AI_ROWS = was; });
    const reads = stubReads(t, Array.from({ length: 10 }, (_, i) => person(i)));
    const answer = await applyQueryData(wrap, { tableId: 'tbl_raw001', limit: 50 });
    assert.ok(answer.rows.length <= 3, `at most the cap, got ${answer.rows.length}`);
    assert.deepEqual(reads.map((a) => a[3]), [[4]], 'the read itself asked for the cap (one more, to know there is more)');
});

test('a dataset over a raw table and app_update_records still refuse before they read a row', async (t) => {
    const reads = stubReads(t, [person(1)]);
    for (const [name, answer] of [
        ['app_query_data (dataset)', await applyQueryData(wrap, { datasetId: 'ds_raw' })],
        ['app_update_records', await applyUpdateRecords(wrap, { tableId: 'tbl_raw001', filter: { email: 'p1@example.test' }, values: { email: 'x' }, dry_run: true })],
    ]) {
        assert.match(String(answer.error), /raw table: its rows .* not sent to the AI model/, name);
        assert.ok(!('rows' in answer) && !JSON.stringify(answer).includes('p1@example.test'), `${name}: no row in the answer`);
    }
    assert.deepEqual(reads, [], 'nothing was read');
});

test('an AI step cannot look rows up in a raw table', async () => {
    await assert.rejects(
        buildTableLookupTools(APP, model, { lookupTables: ['tbl_raw001'] }, { role: 'owner' }, { targetFor: async () => { throw new Error('not reached'); } }),
        (e) => e.status === 400 && /raw table/.test(e.message),
    );
});

test('every builder tool that answers rows is framed as app data', () => {
    const builderTools = AI_ROW_READERS.filter((name) => name.startsWith('app_'));
    assert.deepEqual(builderTools.filter((name) => !APP_DATA_TOOLS.has(name)), [], 'add these tools to APP_DATA_TOOLS (builderPrompt/appDataFrame.mts)');
});
