'use strict';

/**
 * What the data test kinds share (dataTests.mts): the caps on the rows a test holds, reading the rows
 * a person gives and expects, and the comparison of rows with what ran: whole rows or named columns,
 * order only when asked, numbers within a billionth, a person's column shown as hidden.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compareRows, readRowList, readRowsExpectation, readGivenTables, readTotals, totalLines, givenRowsMax, expectedRowsMax } = require('./dataTests.mts');

test('rows are plain values, within the cap; 0 is no cap', () => {
    assert.deepEqual(readRowList([{ a: 1, b: 'x', c: null, d: true }], 'input', 2, 'k'), [{ a: 1, b: 'x', c: null, d: true }]);
    assert.match(readRowList([{ a: 1 }, { a: 2 }, { a: 3 }], 'input', 2, 'k').error, /at most 2/);
    assert.equal(readRowList([{ a: 1 }, { a: 2 }, { a: 3 }], 'input', 0, 'k').length, 3);
    for (const bad of [[{ a: { nested: 1 } }], [{ 'a b': 1 }], [{}], ['text'], 'rows']) assert.ok(readRowList(bad, 'input', 0, 'k').error, JSON.stringify(bad));
});

test('the caps are env values', () => {
    process.env.STUDIO_APP_DATA_TEST_ROWS = '3';
    process.env.STUDIO_APP_DATA_TEST_EXPECT_ROWS = '0';
    try {
        assert.equal(givenRowsMax(), 3);
        assert.equal(expectedRowsMax(), 0);
        assert.match(readGivenTables({ t: [{ a: 1 }, { a: 2 }], u: [{ a: 3 }, { a: 4 }] }, 'given').error, /at most 3/);
        assert.equal(readRowsExpectation({ rows: Array.from({ length: 5 }, (_, i) => ({ a: i })) }, 'expect.rows').rows.length, 5);
    } finally {
        Reflect.deleteProperty(process.env, 'STUDIO_APP_DATA_TEST_ROWS');
        Reflect.deleteProperty(process.env, 'STUDIO_APP_DATA_TEST_EXPECT_ROWS');
    }
    assert.equal(givenRowsMax(), 2000);
});

test('an expectation of rows names its parts, and refuses another', () => {
    assert.deepEqual(readRowsExpectation({ rows: [{ a: 1 }], columns: ['a'], ordered: true }, 'e'), { rows: [{ a: 1 }], columns: ['a'], ordered: true });
    assert.ok(readRowsExpectation({ rows: [{ a: 1 }], sort: 'a' }, 'e').error);
    assert.ok(readRowsExpectation({ rows: [{ a: 1 }], columns: ['a b'] }, 'e').error);
});

const ACTUAL = [{ id: 'x1', region: 'North', amount: '10.00', due: new Date('2026-12-01T00:00:00Z'), email: 'a@example.test' }, { id: 'x2', region: 'South', amount: 5, due: null, email: null }];

test('rows match in any order and by the columns each expected row names; a number is a number', () => {
    const pass = compareRows('r', { rows: [{ region: 'South', amount: 5 }, { region: 'North', amount: 10 }] }, ACTUAL);
    assert.deepEqual(pass.filter((l) => !l.pass), []);
    const date = compareRows('r', { rows: [{ id: 'x1', due: '2026-12-01' }, { id: 'x2', due: '' }] }, ACTUAL);
    assert.deepEqual(date.filter((l) => !l.pass), [], 'a day matches the moment at its start, and empty is empty');
});

test('a row count that is off and a row that nothing matches are lines of their own', () => {
    const lines = compareRows('r', { rows: [{ region: 'North' }, { region: 'North' }, { region: 'West' }] }, ACTUAL).filter((l) => !l.pass);
    assert.deepEqual(lines.map((l) => l.path), ['r.count', 'r[1]', 'r[2]'], 'the second North has no second row to match');
});

test('order counts only when asked', () => {
    const wrong = compareRows('r', { rows: [{ id: 'x2' }, { id: 'x1' }], ordered: true }, ACTUAL).filter((l) => !l.pass);
    assert.deepEqual(wrong.map((l) => l.path), ['r[0]', 'r[1]']);
    assert.deepEqual(compareRows('r', { rows: [{ id: 'x2' }, { id: 'x1' }] }, ACTUAL).filter((l) => !l.pass), []);
});

test('a column that names a person is hidden in a failure line', () => {
    const line = compareRows('r', { rows: [{ email: 'someone@example.test' }] }, ACTUAL, new Set(['email'])).find((l) => !l.pass && l.path === 'r[0]');
    assert.deepEqual(line.expected, { email: '[hidden]' });
    assert.doesNotMatch(JSON.stringify(line), /example\.test/);
});

test('sums per group: a sum that differs, a group nobody expected, and the whole', () => {
    const rows = [{ region: 'North', amount: 10 }, { region: 'North', amount: 20 }, { region: 'South', amount: 5 }];
    const ok = readTotals([{ column: 'amount', is: 35 }, { column: 'amount', by: 'region', is: { North: 30, South: 5 } }], 't');
    assert.deepEqual(totalLines('t', ok, rows).filter((l) => !l.pass), []);
    const off = readTotals([{ column: 'amount', by: 'region', is: { North: 31 } }], 't');
    const lines = totalLines('t', off, rows).filter((l) => !l.pass);
    assert.deepEqual(lines.map((l) => l.path), ['t[0].North', 't[0].South']);
    assert.ok(readTotals([{ column: 'amount', by: 'region', is: 5 }], 't').error);
});
