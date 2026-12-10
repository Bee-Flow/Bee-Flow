/**
 * A chain of stored computed fields has no length limit: neither engine writes a field's rule
 * out into the fields that read it (SQLite reads the generated column, Postgres assigns the
 * fields one after the other in the table's trigger function). So the validator passes a chain
 * in which every field reads the one before it twice, however deep, and the plan for it stays
 * as long as the chain.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/dataModel/storedComputedValidate.chain.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { storedComputedErrors } = require('./storedComputedValidate.mts');
const { computedExprFor } = require('../../core/dataEngine/computedDialect');
const { planMigration } = require('../../core/dataEngine/dataModel/migrationPlan');

const stored = (key, expr) => ({ id: `fld_${key}`, key, name: key, type: 'computed', computed: { expr, stored: true, type: 'number' } });

/** x, f1 = x + x, fN = f(N-1) + f(N-1). */
function doublingTable(depth) {
    const fields = [{ id: 'fld_x', key: 'x', name: 'x', type: 'number' }];
    let prev = 'x';
    for (let i = 1; i <= depth; i++) {
        fields.push(stored(`f${i}`, `${prev} + ${prev}`));
        prev = `f${i}`;
    }
    return { id: 'tbl_chain', key: 'chain', name: 'chain', fields };
}

test('a short chain passes', () => {
    assert.deepEqual(storedComputedErrors({ tables: [doublingTable(5)] }), []);
});

test('a doubling chain of sixty fields passes too, at once', () => {
    const started = Date.now();
    assert.deepEqual(storedComputedErrors({ tables: [doublingTable(60)] }), []);
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test('a field that reads a stored computed field reads its column on both engines', () => {
    assert.equal(computedExprFor('f3 * 2', 'pg'), 'f3 * 2');
    assert.equal(computedExprFor('f3 * 2', 'sqlite'), 'f3 * 2');
});

test('the plan of a sixty-deep doubling chain is as long as the chain, on both engines', () => {
    const model = { modelVersion: 1, tables: [doublingTable(60)] };
    for (const dialect of ['pg', 'sqlite']) {
        const started = Date.now();
        const sql = planMigration({ tables: [] }, model, { dialect }).statements.join('\n');
        assert.ok(Date.now() - started < 2000, `${dialect}: took ${Date.now() - started} ms`);
        assert.ok(sql.length < 20000, `${dialect}: ${sql.length} characters`);
    }
});

test('a circle is still refused, and so is a name that is no column', () => {
    const circle = { id: 'tbl_c', key: 'c', name: 'c', fields: [stored('a', 'b + 1'), stored('b', 'a + 1')] };
    assert.match(storedComputedErrors({ tables: [circle] })[0], /read each other in a circle/);
    const missing = { id: 'tbl_m', key: 'm', name: 'm', fields: [stored('a', 'nowhere + 1')] };
    assert.match(storedComputedErrors({ tables: [missing] })[0], /"nowhere" is not a column of "m"/);
});
