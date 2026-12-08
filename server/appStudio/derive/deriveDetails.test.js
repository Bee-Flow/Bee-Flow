'use strict';

/**
 * Rule sets for a details table (deriveDetails.mts) as a save checks them (validateDataModel):
 * what makes a table a details table of another, and each refusal as a sentence.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveDetails.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { validateDataModel } = require('../dataModel');
const { detailsTablesOf, isDetailsLink } = require('./deriveDetails.mts');

const LINK = { id: 'fld_ddtlink1', key: 'product', name: 'Product', type: 'relation', unique: true, relation: { table: 'tbl_ddtprod1', onDelete: 'cascade' } };
const SPECS = {
    id: 'tbl_ddtspec1', key: 'product_specs', name: 'Product specs',
    fields: [LINK, { id: 'fld_ddtfram1', key: 'frame_cm', name: 'Frame', type: 'number' }, { id: 'fld_ddtmatl1', key: 'material', name: 'Material', type: 'text' }],
};
const FRAME = { id: 'dr_ddtfrm01', kind: 'regex', from: 'description', target: 'frame_cm', patterns: ['(\\d+)CM'] };
const SET = { id: 'ds_ddtspec1', destination: { kind: 'details', table: SPECS.id, link: LINK.id }, rules: [FRAME] };
const products = (deriveDetails) => ({
    id: 'tbl_ddtprod1', key: 'products', name: 'Products',
    fields: [{ id: 'fld_ddtdesc1', key: 'description', name: 'Description', type: 'text' }, { id: 'fld_ddtcode1', key: 'code', name: 'Code', type: 'text' }],
    ...(deriveDetails === undefined ? {} : { deriveDetails }),
});
const modelWith = (deriveDetails, specs = SPECS) => ({ modelVersion: 1, tables: [products(deriveDetails), specs] });
const errorsOf = (deriveDetails, specs) => validateDataModel(modelWith(deriveDetails, specs)).errors;

test('a table with a unique single relation to another is its details table', () => {
    const model = modelWith(undefined);
    assert.deepEqual(detailsTablesOf(model, model.tables[0]).map((t) => [t.table.id, t.link.id]), [[SPECS.id, LINK.id]]);
    assert.equal(isDetailsLink({ ...LINK, unique: false }, { id: 'tbl_ddtprod1' }), false, 'not unique: many rows per row');
    assert.equal(isDetailsLink({ ...LINK, relation: { ...LINK.relation, many: true } }, { id: 'tbl_ddtprod1' }), false);
});

test('a set that names the details table and its link is valid; the link may be named by key', () => {
    assert.deepEqual(errorsOf([SET]), []);
    assert.deepEqual(errorsOf([{ ...SET, destination: { ...SET.destination, link: 'product' } }]), []);
    assert.deepEqual(errorsOf(null), [], 'null clears the sets');
});

test('each wrong set is one sentence naming where it is', () => {
    const cases = [
        [[{ ...SET, id: 'set1' }], /deriveDetails\[0\]\.id must be ds_/],
        [[{ ...SET, extra: 1 }], /unknown keys: extra/],
        [[{ ...SET, destination: { kind: 'fields' } }], /destination must be \{ kind: "details"/],
        [[{ ...SET, destination: { kind: 'details', table: 'tbl_nowhere1', link: LINK.id } }], /must name a table of this app/],
        [[{ ...SET, destination: { kind: 'details', table: 'tbl_ddtprod1', link: 'code' } }], /another table than this one/],
        [[{ ...SET, rules: [] }], /rules must be a list of 1 to/],
        [[SET, { ...SET, id: 'ds_ddtspec2' }], /another rule set already writes table "product_specs"/],
        [[SET, SET], /is used twice/],
        [[{ ...SET, rules: [{ ...FRAME, target: 'code' }] }], /target "code"/],
        [[{ ...SET, rules: [{ ...FRAME, from: 'material' }] }], /reads "material", a field of the details table/],
    ];
    for (const [sets, expected] of cases) {
        const errors = errorsOf(sets);
        assert.ok(errors.some((e) => expected.test(e)), `${expected}: ${JSON.stringify(errors)}`);
    }
});

test('the link must be unique and delete the details row with its row', () => {
    const notUnique = { ...SPECS, fields: [{ ...LINK, unique: false }, ...SPECS.fields.slice(1)] };
    assert.ok(errorsOf([SET], notUnique).some((e) => /must be unique: one details row per row/.test(e)));
    const noCascade = { ...SPECS, fields: [{ ...LINK, relation: { table: 'tbl_ddtprod1' } }, ...SPECS.fields.slice(1)] };
    assert.ok(errorsOf([SET], noCascade).some((e) => /relation\.onDelete "cascade"/.test(e)));
});
