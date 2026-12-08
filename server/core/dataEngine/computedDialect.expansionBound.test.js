/**
 * The written-out Postgres form of a chain of stored computed fields
 * (computedDialect.expandForPg) has a ceiling. Every field that reads another
 * one gets that field's whole rule in its place, so a chain in which each field
 * reads the one before it twice doubles at every step: thirty short fields would
 * write out gigabytes of SQL and hold the event loop for minutes. Past
 * MAX_EXPANDED_COMPUTED_EXPR the emitter refuses with a 400, and it gets there
 * quickly; a normal chain writes out exactly as before.
 *
 * Run: cd server && node --test core/dataEngine/computedDialect.expansionBound.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { computedExprFor, MAX_EXPANDED_COMPUTED_EXPR } = require('./computedDialect');

const stored = (key, expr) => ({ id: `fld_${key}`, key, type: 'computed', computed: { expr, stored: true, type: 'number' } });

/** x, f1 = x + x, fN = f(N-1) + f(N-1). */
function doublingChain(depth) {
    const fields = [{ id: 'fld_x', key: 'x', type: 'number' }];
    let prev = 'x';
    for (let i = 1; i <= depth; i++) {
        fields.push(stored(`f${i}`, `${prev} + ${prev}`));
        prev = `f${i}`;
    }
    return fields;
}

test('the ceiling is a fixed number well above any real chain', () => {
    assert.equal(typeof MAX_EXPANDED_COMPUTED_EXPR, 'number');
    assert.ok(MAX_EXPANDED_COMPUTED_EXPR >= 10000);
});

test('a short chain writes out exactly as before', () => {
    const fields = doublingChain(3);
    assert.equal(computedExprFor('f3 * 2', 'pg', { fields, key: 'f4' }),
        '((((((x + x)::NUMERIC) + ((x + x)::NUMERIC))::NUMERIC) + ((((x + x)::NUMERIC) + ((x + x)::NUMERIC))::NUMERIC))::NUMERIC) * 2');
    // SQLite reads the generated columns themselves: nothing is written out.
    assert.equal(computedExprFor('f3 * 2', 'sqlite', { fields, key: 'f4' }), 'f3 * 2');
});

test('a doubling chain of thirty fields is refused with a 400, without writing it out', () => {
    const fields = doublingChain(30);
    const started = Date.now();
    assert.throws(
        () => computedExprFor('f30 + 1', 'pg', { fields, key: 'top' }),
        (err) => err.status === 400 && err.code === 'computed_expr_too_long' && /top/.test(err.message),
    );
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test('the field a chain grows too long in is the one refused, not a field that reads little', () => {
    const fields = doublingChain(30);
    assert.equal(computedExprFor('f2 + 1', 'pg', { fields, key: 'small' }), '((((x + x)::NUMERIC) + ((x + x)::NUMERIC))::NUMERIC) + 1');
});
