/**
 * The validator and the warehouse layers (layerTableChecks.mts): a raw table is named by nothing of
 * the app; a model table may be read by a screen but written by no step or form.
 *
 * Run: cd server && node --test appStudio/validate/layerTableChecks.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { layerCtx, layerTableFinding, refusedModelWrite } = require('./layerTableChecks.mts');

const MODEL = { tables: [{ id: 'tbl_raw001', layer: 'raw' }, { id: 'tbl_mod001', layer: 'model' }, { id: 'tbl_app001' }] };

test('a raw table is refused everywhere, a model table only where a step writes it', () => {
    const ctx = layerCtx(MODEL);
    assert.deepEqual([...ctx.dataLayerTables], ['tbl_raw001']);
    assert.deepEqual([...ctx.dataModelTables], ['tbl_mod001']);
    assert.equal(layerTableFinding('tbl_mod001', 'p', ctx, 'A list', 'binding'), null, 'a screen may read a model table');
    assert.equal(layerTableFinding('tbl_raw001', 'p', ctx, 'A list', 'binding').code, 'binding.layer_table');
    const pushed = [];
    const push = (_c, f) => pushed.push(f);
    assert.equal(refusedModelWrite(ctx, push, { tableId: 'tbl_mod001', path: 'actions.a.steps[0].tableId', label: 'Step "create_record"', codePrefix: 'step' }), true);
    assert.equal(pushed[0].code, 'step.model_table_read_only');
    assert.match(pushed[0].message, /only its refresh writes it/);
    assert.equal(refusedModelWrite(ctx, push, { tableId: 'tbl_app001', path: 'p', codePrefix: 'step' }), false);
    assert.equal(pushed.length, 1);
});
