'use strict';

/** Measures travel with the app: the export keeps them, the import reads them back, and the model stays valid. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { captureAppDataModel } = require('../core/packaging/scrub');
const { APP_FORMAT, APP_SCHEMA_VERSION, sanitizeAppImport } = require('./appPortability');
const { canonicalizeDataModel, validateDataModel } = require('./dataModel');
const { emptyDefinition } = require('./componentSpecs');
const { measureModel } = require('../testUtils/measureWorld.testkit');

test('an exported and imported app keeps its measures, ids, calculations and formats included', () => {
    const model = canonicalizeDataModel(measureModel()).model;
    assert.equal(model.modelVersion, 2);
    const exported = captureAppDataModel(model);
    const out = sanitizeAppImport({
        format: APP_FORMAT, schemaVersion: APP_SCHEMA_VERSION,
        app: { name: 'Numbers' },
        template: { definition: emptyDefinition('Numbers'), dataModel: exported, datasets: [] },
    });
    assert.deepEqual(out.errors, []);
    const imported = out.template.dataModel;
    assert.deepEqual(imported.measures, model.measures);
    assert.equal(imported.modelVersion, 2);
    assert.deepEqual(validateDataModel(imported).errors, []);
});
