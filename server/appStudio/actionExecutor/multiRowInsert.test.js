/**
 * Joining single-row INSERTs into multi-row ones (multiRowInsert.mts), run against SQLite in
 * memory: the joined statements write exactly the rows the single ones would, in fewer statements,
 * and a statement that is not a plain insert keeps its own.
 *
 * Run: cd server && node --test appStudio/actionExecutor/multiRowInsert.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { mergeInserts } = require('./multiRowInsert.mts');

function db() {
    const d = new Database(':memory:');
    d.exec('CREATE TABLE "t" ("id" INTEGER PRIMARY KEY, "a" TEXT, "n" INTEGER)');
    return d;
}
const ins = (cols, params) => ({ sql: `INSERT INTO "t" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${params.map(() => '?').join(', ')})`, params });
const runAll = (d, statements) => d.transaction(() => statements.forEach((s) => d.prepare(s.sql).run(...s.params)))();
const rows = (d) => d.prepare('SELECT id, a, n FROM "t" ORDER BY id').all().map((r) => [r.id, r.a, r.n]);

test('rows with the same columns land through fewer statements, exactly as the single inserts would write them', () => {
    const singles = [ins(['id', 'a'], [1, 'x']), ins(['id', 'a'], [2, 'y']), ins(['id', 'a', 'n'], [3, 'z', 7]), ins(['id', 'a', 'n'], [4, 'w', 8])];
    const joined = mergeInserts(singles);
    assert.equal(joined.length, 2);
    const one = db();
    const two = db();
    runAll(one, singles);
    runAll(two, joined);
    assert.deepEqual(rows(two), rows(one));
    assert.deepEqual(rows(two), [[1, 'x', null], [2, 'y', null], [3, 'z', 7], [4, 'w', 8]]);
});

test('the value cap starts a new statement, and an insert with a sub-select keeps its own', () => {
    const sub = { sql: 'INSERT INTO "t" ("id", "n") VALUES (?, (SELECT COALESCE(MAX("n"), 0) + 1 FROM "t"))', params: [3] };
    const statements = [ins(['id'], [1]), ins(['id'], [2]), sub, ins(['id'], [4]), ins(['id'], [5]), ins(['id'], [6])];
    const joined = mergeInserts(statements, 2);
    assert.equal(joined.length, 4);
    assert.ok(joined.includes(sub));
    const d = db();
    runAll(d, joined);
    assert.deepEqual(rows(d).map((r) => r[0]), [1, 2, 3, 4, 5, 6]);
    assert.equal(rows(d)[2][2], 1, 'the sub-select ran on its own');
});
