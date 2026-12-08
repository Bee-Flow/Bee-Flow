/**
 * The field options `indexed` and `fulltext` in validateDataModel
 * (fieldIndexValidate.mts), what a stored computed field may read
 * (storedComputedValidate.mts) and the index references canonicalizeDataModel
 * stores.
 *
 * Run: cd server && node --test appStudio/dataModel/fieldIndexValidate.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { validateDataModel, canonicalizeDataModel, DATA_LIMITS } = require('../dataModel');

const text = (key, extra = {}) => ({ id: `fld_${key}01`, key, name: key, type: 'text', ...extra });
const stored = (key, expr, extra = {}) => ({ id: `fld_${key}01`, key, name: key, type: 'computed', computed: { expr, stored: true }, ...extra });
const model = (fields, extra = {}) => ({ modelVersion: 1, tables: [{ id: 'tbl_prices1', key: 'price_list', name: 'Price list', fields, ...extra }] });
const errorsOf = (m) => validateDataModel(m).errors;

test('indexed and fulltext are accepted where they can stand: true, false and null alike', () => {
    assert.deepStrictEqual(errorsOf(model([
        text('brand', { indexed: true, fulltext: true }),
        { ...text('tekst'), type: 'richtext', fulltext: true },
        { id: 'fld_price01', key: 'price', name: 'Price', type: 'number', indexed: true },
        stored('norm', 'upper(brand)', { indexed: true }),
        text('vrij', { indexed: null, fulltext: false }),
    ])), []);
});

test('indexed needs a stored column and a table with its own rows', () => {
    const readTime = { id: 'fld_calc01', key: 'calc', name: 'Calc', type: 'computed', computed: { expr: 'upper(brand)' }, indexed: true };
    assert.deepStrictEqual(errorsOf(model([text('brand'), readTime])),
        ['tables[0].fields[1].indexed: a computed field without a stored column cannot be indexed (a lookup, rollup, many relation or read-time computed field)']);
    assert.deepStrictEqual(errorsOf(model([text('brand', { indexed: 'yes' })])), ['tables[0].fields[0].indexed must be true or null']);
    const linked = model([text('brand', { indexed: true, fulltext: true })], { source: { kind: 'datatable', mode: 'read', datatableId: 'dt_1' } });
    const found = errorsOf(linked);
    assert.ok(found.includes('tables[0].fields[0].indexed: only a table with its own rows takes indexes'), found.join('\n'));
    assert.ok(found.includes('tables[0].fields[0].fulltext: only a table with its own rows takes word search'), found.join('\n'));
});

test('fulltext is for text and richtext fields', () => {
    assert.deepStrictEqual(errorsOf(model([{ id: 'fld_price01', key: 'price', name: 'Price', type: 'number', fulltext: true }])),
        ['tables[0].fields[0].fulltext: word search is for a text or richtext field, not a number field']);
    assert.deepStrictEqual(errorsOf(model([text('brand'), stored('norm', 'upper(brand)', { fulltext: true })])),
        ['tables[0].fields[1].fulltext: word search is for a text or richtext field, not a computed field']);
    assert.deepStrictEqual(errorsOf(model([text('brand', { fulltext: 1 })])), ['tables[0].fields[0].fulltext must be true or null']);
});

test('a stored computed field that reads a name the table does not have is refused, with both named', () => {
    assert.deepStrictEqual(errorsOf(model([text('brand'), stored('norm', 'upper(brandd)'), stored('label', "brandd || ' ' || norm")])),
        ['tables[0]: "brandd" is not a column of "price_list", but the stored computed fields "norm", "label" read it. Keep the field, or change or remove "norm", "label" in the same save.']);
    const readTime = { id: 'fld_calc01', key: 'calc', name: 'Calc', type: 'computed', computed: { expr: 'upper(brand)' } };
    const [noColumn] = errorsOf(model([text('brand'), readTime, stored('norm', 'lower(calc)')]));
    assert.match(noColumn, /"calc" has no column .* but the stored computed field "norm" reads it/);
    // System columns, keywords, functions, string literals and a read-time field's own names are not columns to look for.
    assert.deepStrictEqual(errorsOf(model([text('brand'),
        stored('norm', "CASE WHEN brand LIKE '%unknown%' THEN NULL ELSE coalesce(nullif(trim(brand), ''), id) END"),
        { id: 'fld_calc01', key: 'calc', name: 'Calc', type: 'computed', computed: { expr: 'upper(whatever)' } },
    ])).filter((e) => /stored computed/.test(e)), []);
});

test('a stored computed field may read another one, but never in a circle', () => {
    assert.deepStrictEqual(errorsOf(model([text('brand'), stored('norm', 'upper(brand)'), stored('label', "norm || '!'")])), []);
    assert.deepStrictEqual(errorsOf(model([text('brand'), stored('norm', 'upper(label)'), stored('label', "norm || '!'")])),
        ['tables[0]: stored computed fields read each other in a circle: norm → label → norm']);
    assert.deepStrictEqual(errorsOf(model([stored('self', 'upper(self)')])), ['tables[0]: stored computed fields read each other in a circle: self → self']);
});

test('a computed expression may be 2000 characters long, not longer', () => {
    assert.strictEqual(DATA_LIMITS.MAX_COMPUTED_EXPR, 2000);
    const expr = (n) => `upper(brand) || '${'x'.repeat(n - 18)}'`;
    assert.strictEqual(expr(2000).length, 2000);
    assert.deepStrictEqual(errorsOf(model([text('brand'), stored('norm', expr(2000))])), []);
    assert.ok(errorsOf(model([text('brand'), stored('norm', expr(2001))])).some((e) => /2000/.test(e)));
});

test('canonicalizeDataModel stores index references by field id and drops the ones whose field is gone', () => {
    const { model: out, repairs } = canonicalizeDataModel(model([text('brand'), text('ean')], { indexes: [{ fields: ['brand', 'ean'] }, { fields: ['fld_gone01'] }] }));
    assert.deepStrictEqual(out.tables[0].indexes, [{ fields: ['fld_brand01', 'fld_ean01'] }]);
    assert.ok(repairs.some((r) => /an index named "fld_gone01"/.test(r)), repairs.join('\n'));
    assert.deepStrictEqual(errorsOf(out), []);
    // A table without indexes canonicalises as it always did.
    assert.ok(!('indexes' in canonicalizeDataModel(model([text('brand')])).model.tables[0]));
});
