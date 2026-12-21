'use strict';

/**
 * A data model a newer installation wrote (a `modelVersion` above DATA_MODEL_VERSION) on the
 * App Studio side: canonicalize keeps its version instead of lowering it, the validator refuses
 * it, a save answers `data_model_newer` without opening a transaction, and a template capture
 * (a template file, an app archive) refuses it before anything is stored.
 *
 * Run: cd server && node --test appStudio/dataModel/modelVersion.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { canonicalizeDataModel, validateDataModel } = require('../dataModel');
const { DATA_MODEL_VERSION } = require('../../core/dataEngine/dataModel/vocabularySince.js');
const { emptyDefinition } = require('../componentSpecs');

const TABLE = { id: 'tbl_a1b2c3', key: 'orders', name: 'Orders', fields: [{ id: 'fld_a1b2c3', key: 'title', name: 'Title', type: 'text' }] };
const newer = () => ({ modelVersion: DATA_MODEL_VERSION + 1, tables: [TABLE], futureWords: { layer: 'raw' } });

test('canonicalize keeps a newer version as it is, and says nothing about it', () => {
    const { model, repairs } = canonicalizeDataModel(newer());
    assert.equal(model.modelVersion, DATA_MODEL_VERSION + 1);
    assert.ok(!repairs.some((r) => /modelVersion/.test(r)), repairs.join(' | '));
});

test('canonicalize fills a missing or an older version with the lowest one the model\'s words need', () => {
    assert.equal(canonicalizeDataModel({ tables: [] }).model.modelVersion, 1);
    const old = canonicalizeDataModel({ modelVersion: 0, tables: [] });
    assert.equal(old.model.modelVersion, 1);
    assert.ok(old.repairs.includes('set modelVersion=1'));
    const raw = canonicalizeDataModel({ modelVersion: 1, tables: [{ ...TABLE, layer: 'raw' }] });
    assert.equal(raw.model.modelVersion, 2);
    assert.ok(raw.repairs.includes('set modelVersion=2'));
    // Measures are words of data model version 2.
    const withMeasures = canonicalizeDataModel({ modelVersion: 1, tables: [TABLE], measures: [{ key: 'orders', table: TABLE.id, agg: { fn: 'count' } }] });
    assert.equal(withMeasures.model.modelVersion, 2);
    const withRules = canonicalizeDataModel({ modelVersion: 1, tables: [TABLE], businessRules: { active: [], draft: [] } });
    assert.equal(DATA_MODEL_VERSION, 3);
    assert.equal(withRules.model.modelVersion, 3);
    assert.deepEqual(validateDataModel(withRules.model).errors, []);
    assert.deepEqual(validateDataModel(withMeasures.model).errors, []);
    assert.ok(validateDataModel({ ...withMeasures.model, modelVersion: 1 }).errors.some((e) => /unsupported modelVersion 1 \(expected 2 to 3\)/.test(e)));
});

test('the validator refuses a newer model with the sentence that names the versions', () => {
    const { errors } = validateDataModel(canonicalizeDataModel(newer()).model);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /newer version of Bee Flow/);
    assert.deepEqual(validateDataModel({ modelVersion: DATA_MODEL_VERSION, tables: [] }).errors, []);
});

test('a save refuses a newer model with data_model_newer and never opens a transaction', async () => {
    const { makeDataModelSaver } = require('../../stores/studioAppData/dataModel');
    // The store's barrel hands the data-model contract in; this test uses the part alone.
    require('../../stores/studioAppData/cycleDeps').bindCycleDeps({ dataModel: require('../dataModel'), studioAppDbStore: null, studioAppStore: null });
    let opened = 0;
    const { saveDataModel } = makeDataModelSaver({
        getClient: async () => { opened += 1; throw new Error('no transaction expected'); },
        applyMigration: async () => { throw new Error('no migration expected'); },
        isPg: () => true,
        recountRows: async () => { throw new Error('no recount expected'); },
    });
    const res = await saveDataModel('app-1', 'owner-1', newer());
    assert.equal(res.ok, false);
    assert.equal(res.invalid, true);
    assert.equal(res.code, 'data_model_newer');
    assert.match(res.errors[0], /newer version of Bee Flow/);
    assert.equal(opened, 0);
});

test('a template capture (template file, app archive) refuses a newer data model', () => {
    const { captureTemplate } = require('../templateCapture');
    const out = captureTemplate({ definition: emptyDefinition('Later'), dataModel: newer(), meta: { title: 'Later' } });
    assert.equal(out.ok, false);
    assert.match(out.errors[0], /newer version of Bee Flow/);
    const today = captureTemplate({ definition: emptyDefinition('Now'), dataModel: { modelVersion: DATA_MODEL_VERSION, tables: [TABLE] }, meta: { title: 'Now' } });
    assert.ok(!(today.ok === false && today.errors.some((e) => /newer version/.test(e))), JSON.stringify(today.errors || []));
});
