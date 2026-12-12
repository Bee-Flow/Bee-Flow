/**
 * The search for a formula from examples (recipeExprSearch.mts): found by code in the dialect's
 * closed set of functions, shortest first, bounded, and never from a column that was not given.
 *
 * Run: cd server && node --test core/dataEngine/recipeExprSearch.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { searchExpression, semantics } = require('./recipeExprSearch.mts');
const { parseRecipeExpr } = require('./recipeDialect.mts');

const NAME = { key: 'full_name', type: 'text' };
const ex = (values, output) => ({ values, output });
const NAMES = [
    ex({ full_name: 'Anna Jansen' }, 'Jansen'), ex({ full_name: 'Bram Visser' }, 'Visser'), ex({ full_name: 'Cor Bakker' }, 'Bakker'),
    ex({ full_name: 'Dirk Smit' }, 'Smit'), ex({ full_name: 'Els Mulder' }, 'Mulder'),
];

test('a last name from a full name is found and every example agrees', () => {
    const out = searchExpression([NAME], NAMES, 50_000);
    assert.equal(out.found[0].matched, 5);
    assert.equal(out.found[0].of, 5);
    assert.ok(parseRecipeExpr(out.found[0].expr).ok, 'the result is an expression of the recipe dialect');
    assert.match(out.found[0].expr, /full_name/);
});

test('names with a particle still find a formula that agrees on every example', () => {
    const rows = [ex({ full_name: 'Anna de Vries' }, 'de Vries'), ex({ full_name: 'Bram Visser' }, 'Visser'), ex({ full_name: 'Cor van den Berg' }, 'van den Berg'), ex({ full_name: 'Els Mulder' }, 'Mulder')];
    const out = searchExpression([NAME], rows, 50_000);
    assert.equal(out.found[0].matched, 4);
    const f = out.found[0].expr;
    // The formula is checked against Postgres' own semantics by the SQL check; here it must be one that cuts after the first space.
    assert.match(f, /right\(full_name, length\(full_name\) - strpos\(full_name, ' '\)\)|substr|right/);
});

test('a first name, an initial and a padded code', () => {
    const first = searchExpression([NAME], NAMES.map((r) => ex(r.values, r.values.full_name.split(' ')[0])), 50_000);
    assert.equal(first.found[0].matched, 5);
    const initial = searchExpression([NAME], NAMES.map((r) => ex(r.values, r.values.full_name[0])), 50_000);
    assert.equal(initial.found[0].matched, 5);
    assert.equal(initial.found[0].expr, 'left(full_name, 1)');
    const code = { key: 'code', type: 'number' };
    const padded = searchExpression([code], [ex({ code: 7 }, '0007'), ex({ code: 42 }, '0042'), ex({ code: 1234 }, '1234')], 50_000);
    assert.equal(padded.found[0].matched, 3);
    assert.equal(padded.found[0].expr, "lpad(code, 4, '0')");
});

test('numbers and dates: a sum, a product and the month of a date', () => {
    const cols = [{ key: 'price', type: 'number' }, { key: 'qty', type: 'number' }, { key: 'sold', type: 'date' }];
    const rows = [{ price: 2, qty: 3, sold: '2026-03-09' }, { price: 5, qty: 4, sold: '2026-11-30' }, { price: 1.5, qty: 2, sold: '2025-01-02' }];
    const product = searchExpression(cols, rows.map((r) => ex(r, String(r.price * r.qty))), 50_000);
    assert.equal(product.found[0].matched, 3);
    assert.match(product.found[0].expr, /^(price \* qty|qty \* price)$/);
    const month = searchExpression(cols, rows.map((r, i) => ex(r, String([3, 11, 1][i]))), 50_000);
    assert.equal(month.found[0].expr, 'month(sold)');
});

test('what no function gives is not made up: the best partial result says how many examples it covers', () => {
    const out = searchExpression([NAME], [...NAMES.slice(0, 3), ex({ full_name: 'Gerrit Koning' }, 'nothing like it')], 50_000);
    assert.ok(out.found.every((f) => f.matched < 4), 'no formula covers the odd example');
    assert.ok(out.found.length === 0 || out.found[0].matched >= 3);
});

test('only formulas that read a column are results, and the search is bounded', () => {
    const out = searchExpression([NAME], NAMES.map((r) => ex(r.values, 'x')), 50_000);
    assert.ok(out.found.every((f) => /full_name/.test(f.expr)), 'a constant is no formula');
    const small = searchExpression([NAME], NAMES, 40);
    assert.equal(small.cut, true);
    assert.ok(small.built <= 40);
    assert.deepEqual(searchExpression([NAME], [], 100).found, []);
});

test('the functions behave as Postgres does on the edges the search relies on', () => {
    const s = semantics;
    assert.equal(s.splitPart('a b c', ' ', 2), 'b');
    assert.equal(s.splitPart('a', ' ', 2), '');
    assert.equal(s.leftOf('abcdef', -2), 'abcd');
    assert.equal(s.rightOf('abcdef', -2), 'cdef');
    assert.equal(s.rightOf('abc', 0), '');
    assert.equal(s.lpadOf('abcdef', 3, '0'), 'abc');
    assert.equal(s.lpadOf('7', 3, '0'), '007');
    assert.equal(s.initcapOf('ann dE vries-jansen'), 'Ann De Vries-Jansen');
    assert.equal(s.trimOf('  x  '), 'x');
    assert.equal(s.datePart('week', '2026-01-01'), 1);
    assert.equal(s.datePart('weekday', '2026-03-09'), 1);
});
