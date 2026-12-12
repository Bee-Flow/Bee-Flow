/**
 * PUT /schema with what the Models tab sends when a person makes a measure or the calendar by hand:
 * a new measure without id or key, and the first calendar of an app whose model is still at
 * version 1. The route stores them as the builder's tools do (measureSave.mts): the save gets a
 * measure with an id and a key, and a model at version 2.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/measureSave.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const studioAppStore = require('../stores/studioAppStore');
const studioAppDataStore = require('../stores/studioAppDataStore');
const { _setMoveDepsForTests } = require('../routes/studio/appDataMove.mts');
const { putSchema } = require('../routes/studio/appDataAdmin');
const { canonicalMeasureSave } = require('./measureSave.mts');

const OWNER = 'owner-1';
const APP = { id: 'app-1', userId: OWNER, name: 'Shop' };

/** A model at version 1, as every app without measures stores it. */
const MODEL_V1 = {
    modelVersion: 1,
    tables: [{
        id: 'tbl_orders1', key: 'orders', name: 'Orders',
        fields: [
            { id: 'fld_amount', key: 'amount', name: 'Amount', type: 'number' },
            { id: 'fld_date01', key: 'date', name: 'Date', type: 'date' },
        ],
        access: { default: 'app', roles: {}, rowFilters: {} },
    }],
    roles: [],
    roleMapping: { default: 'app', byGroup: {} },
};

/** The measure the tab's form saves: no id, no key (measureEdit.measureFromDraft). */
const NEW_MEASURE = { name: 'Omzet', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'date' };

const saved = [];
const originals = {};
function stub(obj, name, fn) { originals[name] = [obj, obj[name]]; obj[name] = fn; }

test.beforeEach(() => {
    saved.length = 0;
    _setMoveDepsForTests({ serverEngine: () => 'sqlite', migrating: () => false, engineState: async () => null, saveAndMove: async () => ({}), invalidate: () => undefined });
    stub(studioAppStore, 'getStudioApp', async () => APP);
    stub(studioAppStore, 'canWriteStudioApp', () => true);
    stub(studioAppDataStore, 'saveDataModel', async (_id, _owner, model) => { saved.push(model); return { version: 2, report: {} }; });
    stub(studioAppDataStore, 'reconcileSyncStates', async () => undefined);
    stub(studioAppDataStore, 'forgetImportsOfGoneTables', async () => undefined);
});

test.afterEach(() => {
    for (const [name, [obj, fn]] of Object.entries(originals)) obj[name] = fn;
    _setMoveDepsForTests(null);
});

async function put(model) {
    const res = {
        statusCode: 200, body: undefined,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
    };
    const req = { params: { id: APP.id }, body: { model, expectedVersion: 1 }, session: { user: { id: OWNER } } };
    await putSchema(req, res);
    return res;
}

test('a measure made by hand is saved with an id and a key, on a model raised to version 2', async () => {
    const res = await put({ ...MODEL_V1, measures: [NEW_MEASURE] });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const [model] = saved;
    assert.equal(model.modelVersion, 2);
    assert.match(model.measures[0].id, /^msr_[a-z0-9]{4,}$/);
    assert.equal(model.measures[0].key, 'omzet');
});

test('the first calendar of an app on a version 1 model is saved', async () => {
    const res = await put({ ...MODEL_V1, calendar: { timeZone: 'Europe/Amsterdam' } });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(saved[0].modelVersion, 2);
    assert.deepEqual(saved[0].calendar, { timeZone: 'Europe/Amsterdam' });
});

test('a model without measures or calendar passes through unchanged', () => {
    assert.equal(canonicalMeasureSave(MODEL_V1), MODEL_V1);
});

test('the caller\'s tables are not changed when a measure marks an index', () => {
    const model = { ...MODEL_V1, measures: [NEW_MEASURE] };
    const out = canonicalMeasureSave(model);
    assert.equal(out.tables[0].fields[1].indexed, true, 'the date field the measure reads is indexed');
    assert.equal(MODEL_V1.tables[0].fields[1].indexed, undefined);
});
