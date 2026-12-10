/**
 * What the AI table lookup reads off an app's data model beyond the fields: where derived
 * values come from, and which table is a table's details table.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/tableLookupDerived.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { derivedFieldsOf, detailsTableOf, DETAILS_PREFIX } = require('./tableLookupDerived.mts');

const BIKES = {
    id: 'tbl_bikes', key: 'bikes',
    fields: [{ id: 'f1', key: 'description', type: 'text' }, { id: 'f2', key: 'gears', type: 'number' }, { id: 'f3', key: 'kind', type: 'select' }],
    derive: [
        { id: 'dr_aaaaaa', kind: 'regex', target: 'gears', from: 'description', patterns: ['(\\d+)SPD'] },
        { id: 'dr_bbbbbb', kind: 'regex', target: 'gears', from: 'kind', patterns: ['x'] },
        { id: 'dr_cccccc', kind: 'code', code: 'function derive(row) { return {}; }', targets: ['kind'] },
    ],
};
const SIZES = {
    id: 'tbl_sizes', key: 'bike_sizes',
    fields: [{ id: 's1', key: 'bike', type: 'relation', unique: true, relation: { table: 'tbl_bikes' } }, { id: 's2', key: 'frame_cm', type: 'number' }],
};

test('a derived field says the kind of its first rule and the field it reads', () => {
    assert.deepStrictEqual(derivedFieldsOf({ tables: [BIKES] }, BIKES), {
        gears: { kind: 'regex', from: 'description' },
        kind: { kind: 'code', from: null },
    });
    assert.deepStrictEqual(derivedFieldsOf({ tables: [] }, { fields: [] }), {});
});

// A details rule set as the derive rules keep it: `table.deriveDetails`, its link named by field id.
const DETAILS_SET = {
    id: 'ds_aaaaaa',
    destination: { kind: 'details', table: 'tbl_sizes', link: 's1' },
    rules: [{ id: 'dr_dddddd', kind: 'regex', target: 'frame_cm', from: 'description', patterns: ['(\\d+) ?cm'] }],
};

test('the parent offers the fields its details rule sets fill as details.<field>, read from its own field', () => {
    const bikes = { ...BIKES, deriveDetails: [DETAILS_SET] };
    const derived = derivedFieldsOf({ tables: [bikes, SIZES] }, bikes);
    assert.deepStrictEqual(derived[`${DETAILS_PREFIX}.frame_cm`], { kind: 'regex', from: 'description' });
    assert.ok(!Object.hasOwn(derived, 'frame_cm'), 'not a field of the parent itself');
    assert.deepStrictEqual(derived.gears, { kind: 'regex', from: 'description' }, 'its own rules still count');
});

test('the details table read on its own: the fields a parent fills are derived, from a field it does not hold', () => {
    const bikes = { ...BIKES, deriveDetails: [DETAILS_SET] };
    assert.deepStrictEqual(derivedFieldsOf({ tables: [bikes, SIZES] }, SIZES), { frame_cm: { kind: 'regex', from: null } });
});

test('a details rule set whose table is not the details table the lookup uses adds nothing to the parent', () => {
    const elsewhere = { ...DETAILS_SET, destination: { kind: 'details', table: 'tbl_gone', link: 's1' } };
    const bikes = { ...BIKES, deriveDetails: [elsewhere] };
    assert.ok(!Object.keys(derivedFieldsOf({ tables: [bikes, SIZES] }, bikes)).some((k) => k.startsWith(`${DETAILS_PREFIX}.`)));
    const byKey = { ...DETAILS_SET, destination: { kind: 'details', table: 'tbl_sizes', link: 'bike' } };
    const keyed = { ...BIKES, deriveDetails: [byKey] };
    assert.ok(Object.hasOwn(derivedFieldsOf({ tables: [keyed, SIZES] }, keyed), `${DETAILS_PREFIX}.frame_cm`), 'a link named by key is found too');
});

test('the details table is the one table with a single unique relation to it', () => {
    assert.deepStrictEqual(detailsTableOf({ tables: [BIKES, SIZES] }, BIKES), { table: SIZES, link: 'bike' });
    const loose = { ...SIZES, fields: [{ ...SIZES.fields[0], unique: false }, SIZES.fields[1]] };
    assert.strictEqual(detailsTableOf({ tables: [BIKES, loose] }, BIKES), null, 'not unique: many rows per bike');
    const second = { ...SIZES, id: 'tbl_sizes2', key: 'bike_sizes2' };
    assert.strictEqual(detailsTableOf({ tables: [BIKES, SIZES, second] }, BIKES), null, 'two candidates: none chosen');
    const linked = { ...SIZES, source: { kind: 'datatable', datatableId: 'tbl_abcd', mode: 'read' } };
    assert.strictEqual(detailsTableOf({ tables: [BIKES, linked] }, BIKES), null, 'a linked table keeps no rows here');
    const named = { ...BIKES, fields: [...BIKES.fields, { id: 'f9', key: DETAILS_PREFIX, type: 'text' }] };
    assert.strictEqual(detailsTableOf({ tables: [named, SIZES] }, named), null, 'the prefix is taken by a field');
    const many = { ...SIZES, fields: [{ ...SIZES.fields[0], relation: { table: 'tbl_bikes', many: true } }, SIZES.fields[1]] };
    assert.strictEqual(detailsTableOf({ tables: [BIKES, many] }, BIKES), null);
});

test('the details table its rule sets write is chosen; an extra relation back does not hide it', () => {
    const alt = { id: 's9', key: 'alt', type: 'relation', relation: { table: 'tbl_bikes' } };
    const twoLinks = { ...SIZES, fields: [...SIZES.fields, alt] };
    assert.deepStrictEqual(detailsTableOf({ tables: [BIKES, twoLinks] }, BIKES), { table: twoLinks, link: 'bike' }, 'by shape');
    const bikes = { ...BIKES, deriveDetails: [DETAILS_SET] };
    assert.ok(Object.hasOwn(derivedFieldsOf({ tables: [bikes, twoLinks] }, bikes), `${DETAILS_PREFIX}.frame_cm`));
    const other = { ...SIZES, id: 'tbl_sizes2', key: 'bike_sizes2' };
    assert.deepStrictEqual(detailsTableOf({ tables: [bikes, SIZES, other] }, bikes), { table: SIZES, link: 'bike' }, 'the set names it among two by shape');
});
