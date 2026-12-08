/**
 * The validator refuses a chain of stored computed fields whose Postgres form,
 * with every field it reads written out (core/dataEngine/computedDialect.js),
 * would pass MAX_EXPANDED_COMPUTED_EXPR, and names the fields. It answers fast:
 * the check never writes out more than the ceiling.
 *
 * Run: cd server && node --test appStudio/dataModel/storedComputedValidate.expansion.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { storedComputedErrors } = require('./storedComputedValidate.mts');

const stored = (key, expr) => ({ id: `fld_${key}`, key, name: key, type: 'computed', computed: { expr, stored: true, type: 'number' } });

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

test('a doubling chain of thirty fields is refused, naming the first field that grows too long', () => {
    const started = Date.now();
    const errors = storedComputedErrors({ tables: [doublingTable(30)] });
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /^tables\[0\]: /);
    assert.match(errors[0], /"f\d+"/);
    assert.match(errors[0], /Postgres/);
});
