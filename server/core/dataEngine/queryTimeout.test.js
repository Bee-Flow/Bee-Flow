/**
 * queryTimeout.mts: one test for a read that hit the statement deadline on
 * either engine, and the answer a builder tool gives for it.
 *
 * Run: cd server && node --test core/dataEngine/queryTimeout.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qt = require('./queryTimeout.mts');
const { StatementTimeoutError } = require('../../stores/lib/sqliteStatementRunner');
const { mapPgError } = require('../../stores/lib/pgAppEngineHelpers');

test('a timeout is recognised on both engines, mapped or raw, and nothing else is', () => {
    assert.ok(qt.isQueryTimeout(new StatementTimeoutError('app statement exceeded the 5000 ms limit and was stopped')));
    const raw = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    assert.ok(qt.isQueryTimeout(raw));
    assert.ok(qt.isQueryTimeout(mapPgError(raw)));
    assert.ok(qt.isQueryTimeout(Object.assign(new Error('x'), { cause: raw })));
    assert.ok(qt.isQueryTimeout(Object.assign(new Error('x'), { code: 'query_timeout' })));
    assert.ok(!qt.isQueryTimeout(new Error('boom')));
    assert.ok(!qt.isQueryTimeout(Object.assign(new Error('dup'), { code: '23505' })));
    assert.ok(!qt.isQueryTimeout(null));
    assert.ok(!qt.isQueryTimeout('statement_timeout'));
});

test('mapPgError answers 57014 as statement_timeout and 42883 as a 422, without the raw text', () => {
    const t = mapPgError(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
    assert.strictEqual(t.code, 'statement_timeout');
    assert.strictEqual(t.status, 504);
    const op = mapPgError(Object.assign(new Error('operator does not exist: numeric ~~* unknown'), { code: '42883' }));
    assert.strictEqual(op.status, 422);
    assert.strictEqual(op.code, 'type_mismatch');
    assert.ok(!op.message.includes('~~*'));
});

test('the fields of a read: filter clauses at any depth, the search fields and the sort, once each', () => {
    const fields = qt.readFieldKeys({
        filter: [
            { field: 'description', op: 'contains', value: 'x' },
            { any: [{ field: 'status', op: 'eq', value: 'a' }, { not: { field: 'supplier.name', op: 'search', value: 'y' } }] },
            { all: [{ field: 'description', op: 'startsWith', value: 'z' }] },
            'garbage',
        ],
        search: { value: 'q', fields: ['code', 'description'] },
        sort: { field: 'price', dir: 'asc' },
        orderBy: [{ field: 'code' }, { field: 'listed' }],
    });
    assert.deepStrictEqual(fields, ['description', 'status', 'supplier.name', 'code', 'price', 'listed']);
    assert.deepStrictEqual(qt.readFieldKeys({}), []);
    assert.deepStrictEqual(qt.readFieldKeys({ sort: [{ field: 'a' }, { field: 'b' }] }), ['a', 'b']);
});

test('the answer for a timeout names the code, the fields and a fix, and no value', () => {
    const answer = qt.queryTimeoutAnswer({
        filter: [{ field: 'description', op: 'contains', value: 'SECRET-VALUE' }, { field: 'status', op: 'eq', value: 'open' }],
        search: { value: 'OTHER-VALUE', fields: ['code'] },
    });
    assert.strictEqual(answer.code, 'query_timeout');
    assert.deepStrictEqual(answer.fields, ['description', 'status', 'code']);
    assert.match(answer.error, /took too long/);
    assert.match(answer._fixHint, /indexed/);
    assert.match(answer._fixHint, /"search"/);
    assert.match(answer._fixHint, /description/);
    assert.ok(!JSON.stringify(answer).includes('SECRET-VALUE'));
    assert.ok(!JSON.stringify(answer).includes('OTHER-VALUE'));
    const bare = qt.queryTimeoutAnswer({});
    assert.deepStrictEqual(bare.fields, []);
    assert.strictEqual(bare.code, 'query_timeout');
});
