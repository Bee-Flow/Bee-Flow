/**
 * indexRefs.mts: the column references of a table's declared indexes are stored
 * as field ids, and a reference to a field that is gone is dropped with it.
 *
 * Run: cd server && node --test core/dataEngine/dataModel/indexRefs.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { canonicalizeIndexRefs, canonicalTableIndexes, unknownIndexRefs } = require('./indexRefs.mts');
const { declaredIndexes } = require('./migrationLinked');
const { planMigration } = require('./migrationPlan');

const BRAND = { id: 'fld_brand1', key: 'brand', type: 'text' };
const PRICE = { id: 'fld_price1', key: 'price', type: 'number' };
const table = (indexes, fields = [BRAND, PRICE]) => ({ id: 'tbl_prices1', key: 'price_list', fields, ...(indexes === undefined ? {} : { indexes }) });
const model = (...tables) => ({ modelVersion: 1, tables });

test('a key becomes the field id; an id and a system column stay', () => {
    const out = canonicalizeIndexRefs(model(table([{ fields: ['brand', 'fld_price1'] }, { fields: ['created_at', 'price'] }])));
    assert.deepStrictEqual(out.model.tables[0].indexes, [{ fields: ['fld_brand1', 'fld_price1'] }, { fields: ['created_at', 'fld_price1'] }]);
    assert.deepStrictEqual(out.repairs, [], 'nothing was lost, so nothing to say');
});

test('the same model object comes back when every reference already is in its stored form', () => {
    const stored = model(table([{ fields: ['fld_brand1'] }]), table(undefined));
    assert.strictEqual(canonicalizeIndexRefs(stored).model, stored);
    assert.strictEqual(canonicalizeIndexRefs(null).model, null);
    assert.deepStrictEqual(canonicalTableIndexes(table([{ fields: ['fld_brand1'] }])), { indexes: [{ fields: ['fld_brand1'] }], changed: false, dropped: [] });
});

test('a reference to a field that is gone is dropped; an entry left empty and a repeated entry go too', () => {
    const before = model(table([{ fields: ['fld_gone01', 'fld_price1'] }, { fields: ['fld_gone01'] }, { fields: ['price'] }, { fields: ['brand'] }]));
    const out = canonicalizeIndexRefs(before);
    assert.deepStrictEqual(out.model.tables[0].indexes, [{ fields: ['fld_price1'] }, { fields: ['fld_brand1'] }]);
    assert.deepStrictEqual(out.repairs, ['table "price_list": an index named "fld_gone01", no column of the table any more; taken out of the index']);
    assert.strictEqual(before.tables[0].indexes.length, 4, 'the input is not touched');
    // The last index gone: the key goes with it, as on a table that never had one.
    assert.ok(!('indexes' in canonicalizeIndexRefs(model(table([{ fields: ['fld_gone01'] }]))).model.tables[0]));
});

test('an entry of another shape is left for the validator', () => {
    const odd = [{ fields: [] }, { fields: [7] }, 'brand', { columns: ['brand'] }];
    assert.deepStrictEqual(canonicalTableIndexes(table(odd)), { indexes: odd, changed: false, dropped: [] });
});

test('unknownIndexRefs names what a caller typed that is no column', () => {
    assert.deepStrictEqual(unknownIndexRefs(table(), [{ fields: ['brand', 'brandd'] }, { fields: ['updated_at', 'nope', 'brandd'] }]), ['brandd', 'nope']);
    assert.deepStrictEqual(unknownIndexRefs(table(), undefined), []);
});

test('the planner makes the same index from a key and from an id, so storing ids moves nothing', () => {
    const byKey = table([{ fields: ['brand', 'price'] }]);
    const byId = canonicalizeIndexRefs(model(byKey)).model.tables[0];
    assert.deepStrictEqual([...declaredIndexes(byId)], [...declaredIndexes(byKey)]);
    assert.deepStrictEqual(planMigration(model(byKey), model(byId), { dialect: 'pg' }).statements, []);
    // And a renamed field keeps its index: the reference no longer follows the key.
    const renamed = { ...byId, fields: [{ ...BRAND, key: 'make' }, PRICE] };
    assert.deepStrictEqual(planMigration(model(byId), model(renamed), { dialect: 'pg' }).statements, ['ALTER TABLE "price_list" RENAME COLUMN "brand" TO "make"']);
});
