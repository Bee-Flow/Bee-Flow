'use strict';

/**
 * deriveProvenance.mts: per derived field the rule that fills it, its kind and the fields it reads,
 * for the fields of the table and those of its details table.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveProvenance.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { derivedFieldsOf } = require('./deriveProvenance.mts');

const PRODUCTS = {
    id: 'tbl_prvprod1', key: 'products', name: 'Products',
    fields: [
        { id: 'fld_prvdesc1', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_prvbrnd1', key: 'brand', name: 'Brand', type: 'text' },
        { id: 'fld_prvspd01', key: 'speeds', name: 'Speeds', type: 'integer' },
        { id: 'fld_prvlabl1', key: 'label', name: 'Label', type: 'text' },
        { id: 'fld_prvkind1', key: 'kind', name: 'Kind', type: 'text' },
    ],
    derive: [
        { id: 'dr_prvspd01', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] },
        { id: 'dr_prvspd02', kind: 'regex', from: 'brand', target: 'speeds', patterns: ['(\\d+)'], when: { field: 'speeds', op: 'isNull' } },
        { id: 'dr_prvlab01', kind: 'expr', target: 'label', expr: "brand + ' ' + kind" },
    ],
    deriveDetails: [{
        id: 'ds_prvspec1',
        destination: { kind: 'details', table: 'tbl_prvspec1', link: 'fld_prvlink1' },
        rules: [{ id: 'dr_prvfrm01', kind: 'regex', from: 'description', target: 'frame_cm', patterns: ['(\\d+)CM'] }],
    }],
};
const SPECS = {
    id: 'tbl_prvspec1', key: 'product_specs', name: 'Product specs',
    fields: [
        { id: 'fld_prvlink1', key: 'product', name: 'Product', type: 'relation', unique: true, relation: { table: PRODUCTS.id, onDelete: 'cascade' } },
        { id: 'fld_prvfram1', key: 'frame_cm', name: 'Frame', type: 'number' },
    ],
};
const MODEL = { tables: [PRODUCTS, SPECS] };

test('every derived field, with its rule kind, its source and what it reads', () => {
    const out = derivedFieldsOf(MODEL, PRODUCTS);
    assert.deepEqual(out.map((f) => [f.table, f.field, f.setId, f.kind, f.from]), [
        ['tbl_prvprod1', 'speeds', 'fields', 'regex', 'description'],
        ['tbl_prvprod1', 'label', 'fields', 'expr', null],
        ['tbl_prvspec1', 'frame_cm', 'ds_prvspec1', 'regex', 'description'],
    ]);
    const speeds = out[0];
    assert.deepEqual(speeds.rules.map((r) => r.id), ['dr_prvspd01', 'dr_prvspd02'], 'a fallback rule is listed after the first');
    assert.deepEqual(speeds.reads.sort(), ['brand', 'description', 'speeds']);
    assert.deepEqual(out[1].reads.sort(), ['brand', 'kind'], 'an expression reads the fields it names');
    assert.deepEqual(out[2].destination, { kind: 'details', table: 'tbl_prvspec1', link: 'fld_prvlink1' });
});

test('a table without rules has no derived fields; a details set whose table is gone is left out', () => {
    assert.deepEqual(derivedFieldsOf(MODEL, SPECS), []);
    const orphan = derivedFieldsOf({ tables: [PRODUCTS] }, PRODUCTS);
    assert.deepEqual(orphan.map((f) => f.field), ['speeds', 'label']);
});
