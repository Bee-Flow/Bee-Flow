/**
 * Saving a data model a newer install wrote (a modelVersion above what this one reads):
 * PUT /:id/schema answers 422 data_model_newer and writes nothing. And a save the store refuses
 * because a running job or sync writes into a table it restructures
 * (stores/studioAppData/tableBusy.mts) answers 409 with code `table_busy` and the store's sentence.
 *
 * Run: cd server && node --test routes/studioAppData.modelVersion.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../testUtils/routeHarness');
const { DATA_MODEL_VERSION } = require('../core/dataEngine/dataModel/vocabularySince.js');
const { storeError } = require('../stores/lib/storeError');

const APP_ID = '5b0a7c1e-0000-4000-8000-0000000000aa';
const isWrite = (sql) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql);

const { db, api } = h.routeUnderTest(test, '/api/studio-apps', () => require('./studioAppData'), {
    answer: (sql) => {
        if (/^\s*SELECT\b/i.test(sql) && /FROM studio_apps\b/i.test(sql)) {
            return { rows: [{ id: APP_ID, user_id: h.USER.id, organization_id: 'org1', name: 'Orders', definition: {}, engine: 'pg' }] };
        }
        return undefined;
    },
});

test('a newer data model is refused with 422 data_model_newer and nothing is written', async () => {
    await require('../stores/studioAppStore').initDB(); // the schema's own backfills are not this request's writes
    await db.settle();
    const res = await api.call('PUT', `/api/studio-apps/${APP_ID}/schema`, {
        body: { model: { modelVersion: DATA_MODEL_VERSION + 1, tables: [] }, expectedVersion: 3 },
    });
    assert.strictEqual(res.status, 422, JSON.stringify(res.body));
    assert.strictEqual(res.body.code, 'data_model_newer');
    assert.match(res.body.error, /newer version of Bee Flow/);
    assert.deepStrictEqual(db.queries.filter(isWrite), []);
    assert.ok(!db.queries.some((q) => /studio_app_data_meta/.test(q)), 'the stored model is not even read');
});

test('a save refused as table_busy answers 409 with its code and sentence', async () => {
    await db.settle();
    const store = require('../stores/studioAppDataStore');
    const real = store.saveDataModel;
    let asked = 0;
    store.saveDataModel = async () => {
        asked += 1;
        throw storeError(409, 'table_busy', 'Table "people" is being filled by a running job or sync. Save this change once it has finished.', { tables: ['people'] });
    };
    try {
        const res = await api.call('PUT', `/api/studio-apps/${APP_ID}/schema`, {
            body: { model: { modelVersion: 1, tables: [] }, expectedVersion: 3 },
        });
        assert.strictEqual(asked, 1);
        assert.strictEqual(res.status, 409, JSON.stringify(res.body));
        assert.strictEqual(res.body.code, 'table_busy');
        assert.match(res.body.error, /"people" is being filled/);
        assert.ok(!res.body.conflict, 'not the version conflict');
    } finally {
        store.saveDataModel = real;
    }
});

test('a save the check before publication refuses answers its code, sentence and lines, and the acknowledgements reach the store', async () => {
    await db.settle();
    const store = require('../stores/studioAppDataStore');
    const real = store.saveDataModel;
    let opts = null;
    const goLive = { lines: [{ key: 'live_reads_field:orders.amount', need: 'ack' }], missingAcks: ['live_reads_field:orders.amount'], changeRoute: [] };
    store.saveDataModel = async (_id, _owner, _model, o) => {
        opts = o;
        throw storeError(409, 'golive.needs_ack', 'The live version reads orders.amount.', goLive);
    };
    try {
        const res = await api.call('PUT', `/api/studio-apps/${APP_ID}/schema`, {
            body: { model: { modelVersion: 1, tables: [] }, expectedVersion: 3, goLiveAcks: ['probe'] },
        });
        assert.deepStrictEqual([res.status, res.body.code, res.body.goLive], [409, 'golive.needs_ack', goLive]);
        assert.deepStrictEqual([opts.goLive.acks, opts.goLive.reasons, opts.goLive.actorId], [['probe'], [], h.USER.id]);
    } finally {
        store.saveDataModel = real;
    }
});

test('GET schema of a model with measures names, per role, the measures it may not see (the server\'s rule)', async () => {
    await db.settle();
    const store = require('../stores/studioAppDataStore');
    const { measureModel } = require('../testUtils/measureWorld.testkit');
    const real = store.getDataModel;
    store.getDataModel = async () => ({ model: measureModel(), modelVersion: 7 });
    try {
        const res = await api.call('GET', `/api/studio-apps/${APP_ID}/schema`);
        assert.strictEqual(res.status, 200, JSON.stringify(res.body));
        assert.deepStrictEqual(res.body.hiddenMeasures.member, ['north_revenue', 'north_share', 'salary_total']);
        assert.deepStrictEqual(res.body.hiddenMeasures.manager, []);
    } finally {
        store.getDataModel = real;
    }
});
