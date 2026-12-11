/**
 * The dataset cache's params hash covers the whole descriptor: two descriptors
 * that differ in any key, at any depth, get their own cache entry. A fixed list of
 * keys missed every key it did not name (`match` was one), and two such
 * descriptors then shared one entry and served each other's numbers.
 *
 * Run: node --test appStudio/datasetCache.paramsHash.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';
require('../testUtils/routeHarness').recordDb();

const { computeParamsHash } = require('./datasetCache');

const BASE = { groupBy: [{ field: 'amount', binWidth: 10, as: 'band' }], aggregates: [{ fn: 'count', as: 'n' }] };

test('descriptors that differ only in binWidth get their own entry', () => {
    const wide = { ...BASE, groupBy: [{ field: 'amount', binWidth: 50, as: 'band' }] };
    assert.notStrictEqual(computeParamsHash('orders', BASE), computeParamsHash('orders', wide));
});

test('a key outside the old list of SQL keys moves the hash too', () => {
    const filters = [{ field: 'region', op: 'eq', value: 'north' }, { field: 'region', op: 'eq', value: 'south' }];
    const all = computeParamsHash('orders', { ...BASE, filters, match: 'all' });
    const any = computeParamsHash('orders', { ...BASE, filters, match: 'any' });
    assert.notStrictEqual(all, any, 'match');
    assert.notStrictEqual(computeParamsHash('orders', { ...BASE, someFutureKey: 1 }), computeParamsHash('orders', BASE));
});

test('key order does not matter, and a null key is an absent key', () => {
    const reordered = { aggregates: BASE.aggregates, groupBy: BASE.groupBy };
    assert.strictEqual(computeParamsHash('orders', reordered), computeParamsHash('orders', BASE));
    assert.strictEqual(computeParamsHash('orders', { ...BASE, sort: null, orderBy: undefined }), computeParamsHash('orders', BASE));
});

test('the table is part of the hash', () => {
    assert.notStrictEqual(computeParamsHash('orders', BASE), computeParamsHash('invoices', BASE));
});
