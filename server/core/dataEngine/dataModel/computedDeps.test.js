/**
 * computedDeps.mts: the columns a stored computed expression reads, the fields
 * that depend on a column, their order and circles.
 *
 * Run: cd server && node --test core/dataEngine/dataModel/computedDeps.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const deps = require('./computedDeps.mts');

const stored = (id, expr, type) => ({ id: `fld_${id}`, key: id, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) } });
const text = (id) => ({ id: `fld_${id}`, key: id, type: 'text' });
const TABLE = {
    id: 'tbl_p', key: 'catalogue',
    fields: [
        text('description'), text('brand'), { id: 'fld_price', key: 'price', type: 'number' },
        stored('cat_1', "CASE WHEN description LIKE '%EBIKE%' THEN 'ebike' END"),
        stored('cat_2', "CASE WHEN instr(description, 'LIGHT') > 0 THEN 'light' END"),
        stored('category', 'coalesce(cat_1, cat_2)'),
        stored('label', "category || ' ' || \"brand\""),
        { id: 'fld_rt', key: 'rt', type: 'computed', computed: { expr: 'price * 2' } },
        { id: 'fld_date', key: 'date', type: 'date' },
    ],
};

/** Expression, the names it reads, and what the case is about. */
const READS = [
    ["a || 'b c' || \"D\"", ['a', 'd'], 'a string literal is no name; a quoted name is'],
    ['CAST(price AS integer) + round(vat, 2)', ['price', 'vat'], 'a type after AS and a function name are no columns'],
    ['x::numeric + y::double precision', ['x', 'y'], 'a type after :: is no column'],
    ['extract(year FROM made_on)', ['made_on'], 'a date part is no column'],
    ["trim(both ' ' from title) COLLATE NOCASE", ['title'], 'a collation is no column'],
    ['CASE WHEN a IS NOT NULL AND b IN (1, 2) THEN c ELSE d END', ['a', 'b', 'c', 'd'], 'syntax words are no columns'],
    ["ts AT TIME ZONE 'UTC'", ['ts'], 'AT TIME ZONE is syntax'],
    ["date '2026-01-01' < date", ['date'], 'a typed literal is syntax, the bare word a column'],
    ["it's broken", [], 'not an expression: nothing is read'],
];

test('columnRefs reads names, never string literals, calls, types or syntax words', () => {
    for (const [expr, names, why] of READS) {
        assert.deepStrictEqual(deps.columnRefs(expr).map((r) => r.name), names, why);
    }
    const ref = deps.columnRefs('  "brand" || x')[0];
    assert.deepStrictEqual([ref.at, ref.end, ref.quoted], [2, 9, true]);
});

test('referencedKeys keeps to the fields of the table, case-insensitively', () => {
    assert.deepStrictEqual(deps.referencedKeys('Description || brand || created_at || nope', TABLE), ['description', 'brand']);
    assert.deepStrictEqual(deps.referencedKeys("strftime('%Y', date)", TABLE), ['date']);
    assert.deepStrictEqual(deps.referencedKeys('CAST(price AS date)', TABLE), ['price'], 'a type name after AS is not the field of that key');
});

test('dependentsOf follows the chain; topoOrder puts what is read first', () => {
    assert.deepStrictEqual([...deps.dependentsOf(TABLE, ['fld_description'])].sort(), ['fld_cat_1', 'fld_cat_2', 'fld_category', 'fld_label']);
    assert.deepStrictEqual([...deps.dependentsOf(TABLE, ['fld_cat_2'])].sort(), ['fld_category', 'fld_label']);
    assert.deepStrictEqual([...deps.dependentsOf(TABLE, ['fld_price'])], [], 'a read-time field is not a generated column');
    const shuffled = { ...TABLE, fields: [...TABLE.fields].reverse() };
    const order = deps.topoOrder(shuffled, ['fld_label', 'fld_category', 'fld_cat_1', 'fld_cat_2']);
    assert.ok(order.indexOf('fld_cat_1') < order.indexOf('fld_category'));
    assert.ok(order.indexOf('fld_cat_2') < order.indexOf('fld_category'));
    assert.ok(order.indexOf('fld_category') < order.indexOf('fld_label'));
    assert.deepStrictEqual(deps.topoOrder(TABLE, ['fld_cat_2', 'fld_cat_1']), ['fld_cat_1', 'fld_cat_2'], 'independent fields keep the table order');
});

test('findCycle names the circle; a chain has none', () => {
    assert.strictEqual(deps.findCycle(TABLE), null);
    const circle = { id: 'tbl_c', key: 'c', fields: [stored('a', 'b + 1'), stored('b', 'c + 1'), stored('c', 'a + 1'), stored('d', 'a')] };
    assert.deepStrictEqual(deps.findCycle(circle), ['a', 'b', 'c', 'a']);
    assert.deepStrictEqual(deps.findCycle({ fields: [stored('self', 'self + 1')] }), ['self', 'self']);
    assert.strictEqual(deps.topoOrder(circle, ['fld_a', 'fld_b', 'fld_c', 'fld_d']).length, 4, 'a circle still yields every field');
});

test('missingReads reports a name that is no column, with every field that reads it', () => {
    assert.deepStrictEqual(deps.missingReads(TABLE), []);
    const broken = {
        id: 'tbl_b', key: 'b',
        fields: [
            text('a'), { id: 'fld_rt', key: 'rt', type: 'computed', computed: { expr: 'a' } },
            stored('x', 'gone || a'), stored('y', '"gone" || rt'), stored('z', "CAST(a AS bigint) || now || id"),
        ],
    };
    assert.deepStrictEqual(deps.missingReads(broken), [
        { name: 'gone', why: 'unknown', readers: ['x', 'y'] },
        { name: 'rt', why: 'no_column', readers: ['y'] },
    ]);
});
