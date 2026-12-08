/**
 * The table lookup without a database: how a table is described (order, field
 * descriptions, units, derived provenance, relation targets, profile values), which
 * ops a call may ask, and that a profile never names a column the reader may not use.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/tableLookup.describe.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const L = require('./tableLookup.mts');

const BIKES = {
    id: 'tbl_bikes', key: 'bikes',
    fields: [
        { id: 'fld_a', key: 'note', type: 'text' },
        { id: 'fld_b', key: 'gears', type: 'number' },
        { id: 'fld_c', key: 'description', type: 'text', fulltext: true, description: 'The line of text as the supplier sends it' },
        { id: 'fld_d', key: 'code', type: 'text', unique: true },
        { id: 'fld_e', key: 'brand', type: 'relation', relation: { table: 'tbl_brands' } },
        { id: 'fld_f', key: 'price', type: 'number', display: { currency: 'EUR', decimals: 2 } },
        { id: 'fld_h', key: 'weight', type: 'number', display: { unit: 'kg' } },
        { id: 'fld_g', key: 'color', type: 'text' },
    ],
};
const BRANDS = { id: 'tbl_brands', key: 'brands', name: 'Brands', fields: [{ id: 'fld_n', key: 'name', type: 'text' }] };
const ALL = { where: '1=1', params: [] };

function target(over = {}) {
    const calls = [];
    return {
        calls,
        target: {
            table: { id: 'tbl_bikes', name: 'Bikes' },
            tableMeta: BIKES,
            accessFilter: ALL,
            dialect: 'pg',
            columns: BIKES.fields.map((f) => f.key),
            related: { brand: { tableMeta: BRANDS, accessFilter: ALL, name: 'Brands' } },
            derived: { gears: { kind: 'regex', from: 'note' } },
            query: async (sql, params) => { calls.push({ sql, params }); return over.query ? over.query(sql, params, calls.length) : { rows: [] }; },
            ...over.target,
        },
    };
}

const CAPS = L.chatLookupCaps();

test('the columns come key first, then word search, then derived, then the rest', () => {
    const t = target().target;
    assert.deepStrictEqual(L.columnOrder(t, t.columns), ['code', 'description', 'gears', 'note', 'brand', 'price', 'weight', 'color']);
});

test('a column says its description, unit, provenance and the table its relation points at', () => {
    const t = target().target;
    const cols = L.describeColumns(t.tableMeta, t.columns, { related: t.related, derived: t.derived });
    const line = L.renderTableLine({ id: 'tbl_bikes', name: 'Bikes', columns: cols });
    assert.match(line, /description \(text, word search\) — The line of text as the supplier sends it/);
    assert.match(line, /price \(number, in EUR\)/, 'a currency is said like a unit');
    assert.match(line, /weight \(number, in kg\)/);
    assert.match(line, /gears \(number\) — derived: taken out of note by a pattern; empty = not found in the text/);
    assert.match(line, /brand \(relation to Brands, filter with brand\.<its column>\)/);
    assert.ok(line.indexOf('code') < line.indexOf('description'), 'the key comes first');
});

test('a cached profile lists the few values of a text column like options', () => {
    const t = target().target;
    const profile = { rows: 10, computedAt: 'x', columns: { color: { fill: 1, filled: 10, distinct: 2, top: [{ value: 'red', count: 6 }, { value: 'blue', count: 4 }], complete: true } } };
    const [color] = L.describeColumns(t.tableMeta, ['color'], { profile });
    assert.deepStrictEqual(color.options, ['red', 'blue']);
    const partial = { ...profile, columns: { color: { ...profile.columns.color, complete: false } } };
    assert.ok(!L.describeColumns(t.tableMeta, ['color'], { profile: partial })[0].options);
});

test('the default returned columns follow the same order', () => {
    const { plan } = L.parseLookup({ search: 'x' }, target().target, CAPS);
    assert.deepStrictEqual(plan.fields.slice(0, 3), ['code', 'description', 'gears']);
});

test('a search always looks in the column the derive rules read, next to the word-search ones', () => {
    const { plan } = L.parseLookup({ search: 'x' }, target().target, CAPS);
    assert.deepStrictEqual(plan.searchFields, ['description', 'note']);
});

test('ops: one per call, never with lookups or distinct, and only on readable columns', () => {
    const t = target().target;
    const parse = (args) => L.parseLookup(args, t, CAPS);
    assert.match(parse({ describe: true, aggregate: { op: 'count' } }).error, /one of describe, aggregate per call/);
    assert.match(parse({ describe: true, distinct: 'color' }).error, /not with lookups or distinct/);
    assert.match(parse({ find_values: { terms: ['x'] }, lookups: [{ search: 'a' }] }).error, /not with lookups/);
    assert.match(parse({ find_values: { terms: [] } }).error, /needs terms/);
    assert.match(parse({ find_values: { terms: ['x'], columns: ['price'] } }).error, /"price" is not a text or select column/);
    assert.match(parse({ aggregate: { op: 'sum', field: 'color' } }).error, /sum needs a number column/);
    assert.match(parse({ aggregate: { op: 'median', field: 'price' } }).error, /aggregate.op is one of/);
    assert.match(parse({ aggregate: { op: 'avg' } }).error, /avg needs a field/);
    assert.match(parse({ aggregate: { op: 'count', group_by: ['a', 'b', 'c'] } }).error, /at most 2 columns/);
    assert.match(parse({ describe: ['secret'] }).error, /"secret" is not a column/);
    assert.deepStrictEqual(parse({ find_values: ['red', 'rood'] }).plan.op, { kind: 'find_values', terms: ['red', 'rood'], columns: ['note', 'description', 'code', 'color'], named: false });
    assert.deepStrictEqual(parse({ aggregate: { op: 'count', group_by: 'brand' } }).plan.op, { kind: 'aggregate', fn: 'count', field: null, groupBy: ['brand'] });
});

test('a filter through a relation is accepted only for a handed-over relation and a column there', () => {
    const t = target().target;
    assert.ok(L.parseLookup({ filters: [{ field: 'brand.name', op: 'eq', value: 'TORVEL' }] }, t, CAPS).plan);
    assert.match(L.parseLookup({ filters: [{ field: 'brand.id', op: 'eq', value: 'x' }] }, t, CAPS).error, /not a column you may filter on/);
    const bare = target({ target: { related: undefined } }).target;
    assert.match(L.parseLookup({ filters: [{ field: 'brand.name', op: 'eq', value: 'x' }] }, bare, CAPS).error, /not a column you may filter on/);
    const hidden = target({ target: { related: { brand: { tableMeta: BRANDS, accessFilter: { where: '1=0', params: [] } } } } }).target;
    assert.match(L.parseLookup({ filters: [{ field: 'brand.name', op: 'eq', value: 'x' }] }, hidden, CAPS).error, /not a column you may filter on/);
    assert.match(L.parseLookup({ sort: { field: 'brand.name' } }, t, CAPS).error, /not a column you may sort on/);
});

test('describe answers only the asked, readable columns of a cached profile', async () => {
    const profile = {
        rows: 5, computedAt: '2026-12-08T00:00:00.000Z',
        columns: { color: { fill: 0.6, filled: 3, distinct: 2, top: [{ value: 'red', count: 2 }], complete: true }, secret: { fill: 1, filled: 5, top: [{ value: 'S3CR3T', count: 5 }] } },
    };
    const modes = [];
    const t = target({ target: { profile: async (mode) => { modes.push(mode); return { profile, stale: true }; } } }).target;
    const { output } = await L.lookup(t, { describe: ['color'] }, CAPS);
    assert.deepStrictEqual(modes, ['describe']);
    assert.strictEqual(output.describe.rows, 5);
    assert.deepStrictEqual(output.describe.columns.map((c) => c.filled), ['60%']);
    assert.ok(!JSON.stringify(output).includes('S3CR3T'));
    assert.ok(output.notes.some((n) => /older than the latest changes/.test(n)));
});

test('describe without a profile source profiles a small table live and refuses a big one', async () => {
    const big = target({ query: () => ({ rows: [{ total: 50_001 }] }) });
    const { output } = await L.lookup(big.target, { describe: true }, CAPS);
    assert.strictEqual(big.calls.length, 1);
    assert.ok(output.notes.some((n) => /too large to profile on the spot/.test(n)));
    assert.ok(!output.describe.rows);
});

test('the tool parameters offer describe, find_values and aggregate', () => {
    const p = L.lookupToolParameters({ idParam: 'table', ids: ['a'], maxLookups: 3, maxLimit: 10, lookupMaxLimit: 5 });
    assert.ok(p.properties.describe && p.properties.find_values && p.properties.aggregate);
    assert.deepStrictEqual(p.properties.aggregate.properties.op.enum, ['count', 'sum', 'avg', 'min', 'max', 'countDistinct']);
});
