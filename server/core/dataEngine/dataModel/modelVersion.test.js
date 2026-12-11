'use strict';

/**
 * The data model's own version (modelVersion.mts): which models a newer installation wrote,
 * and the 422 they are refused with.
 *
 * Run: cd server && node --test core/dataEngine/dataModel/modelVersion.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const mv = require('./modelVersion.mts');
const { DATA_MODEL_VERSION } = require('./vocabularySince.js');

test('the version this installation reads is the one vocabularySince.js holds', () => {
    assert.equal(mv.DATA_MODEL_VERSION, DATA_MODEL_VERSION);
    assert.ok(Number.isInteger(DATA_MODEL_VERSION) && DATA_MODEL_VERSION >= 1);
});

test('a model above that version is newer; the current, an older, a missing or an unreadable version is not', () => {
    assert.equal(mv.isDataModelNewer({ modelVersion: DATA_MODEL_VERSION + 1, tables: [] }), true);
    assert.equal(mv.isDataModelNewer({ modelVersion: DATA_MODEL_VERSION + 0.5 }), true);
    assert.equal(mv.isDataModelNewer({ modelVersion: DATA_MODEL_VERSION, tables: [] }), false);
    assert.equal(mv.isDataModelNewer({ modelVersion: 0 }), false);
    assert.equal(mv.isDataModelNewer({ tables: [] }), false);
    assert.equal(mv.isDataModelNewer({ modelVersion: '99' }), false, 'text is not a version (the validator refuses it)');
    assert.equal(mv.isDataModelNewer(null), false);
    assert.equal(mv.isDataModelNewer([]), false);
});

test('the refusal is a 422 data_model_newer that names both versions', () => {
    const model = { modelVersion: DATA_MODEL_VERSION + 1 };
    const err = /** @type {Error & { status: number, code: string }} */ (mv.dataModelNewerError(model));
    assert.equal(err.status, 422);
    assert.equal(err.code, 'data_model_newer');
    assert.match(err.message, new RegExp(`version ${DATA_MODEL_VERSION + 1};`));
    assert.match(err.message, new RegExp(`reads up to ${DATA_MODEL_VERSION}\\)`));
    assert.deepEqual(mv.dataModelNewerBody(model), { error: err.message, code: 'data_model_newer' });
});
