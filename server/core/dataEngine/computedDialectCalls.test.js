/**
 * The SQLite idioms of a stored computed expression on Postgres: the rewrite
 * (computedDialectCalls.mts, through computedDialect.translateComputedExpr) and
 * the written-out chain of stored computed fields (computedExprFor with the
 * table's fields). Each idiom is EXECUTED on SQLite as written and on Postgres
 * (PGlite) as rewritten, over the same rows: the two must answer the same.
 *
 * Run: cd server && node --test core/dataEngine/computedDialectCalls.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { PGlite } = require('@electric-sql/pglite');

const { translateComputedExpr, computedExprFor } = require('./computedDialect');
const { rewriteSqliteCalls, sqliteOnlyFunctions } = require('./computedDialectCalls.mts');
const { ddlForTable, ddlForStoredComputedColumn } = require('./dataModel/ddl');

test('ifnull, iif, instr, min/max and LIKE are rewritten; strings and other calls are not', () => {
    assert.equal(rewriteSqliteCalls("ifnull(a, 'x')"), "coalesce(a, 'x')");
    assert.equal(rewriteSqliteCalls('IIF(a > 1, b, c)'), '(CASE WHEN a > 1 THEN b ELSE c END)');
    assert.equal(rewriteSqliteCalls('iif(a > 1, b)'), '(CASE WHEN a > 1 THEN b END)');
    assert.equal(rewriteSqliteCalls("instr(name, 'H35')"), "strpos((name)::text, ('H35')::text)");
    assert.equal(rewriteSqliteCalls('max(a, b)'), '(CASE WHEN (a) IS NULL OR (b) IS NULL THEN NULL ELSE greatest(a, b) END)');
    assert.equal(rewriteSqliteCalls('max(a)'), 'max(a)', 'one argument is the aggregate: left for the database to refuse');
    assert.equal(rewriteSqliteCalls("a like '%x%' AND b NOT LIKE 'y'"), "a ILIKE '%x%' AND b NOT ILIKE 'y'");
    assert.equal(rewriteSqliteCalls("'ifnull(a, b) LIKE iif(1,2,3)' || lower(x)"), "'ifnull(a, b) LIKE iif(1,2,3)' || lower(x)");
    assert.equal(
        rewriteSqliteCalls("  iif(instr(a, ','), ifnull(b, 'n'), 'z')  "),
        "  (CASE WHEN strpos((a)::text, (',')::text) THEN coalesce(b, 'n') ELSE 'z' END)  ",
        'nested calls are rewritten inside out and the surrounding text is kept',
    );
    assert.equal(rewriteSqliteCalls("it's broken ifnull(a, b)"), "it's broken ifnull(a, b)", 'not an expression: untouched');
    assert.deepEqual(sqliteOnlyFunctions("strftime('%Y', d) || printf('%d', n) || strftime('%m', d) || 'hex(x)'"), ['strftime', 'printf']);
});

test('each idiom answers the same on SQLite as written and on Postgres as rewritten', async () => {
    const rows = [
        ['r1', 'TORVEL CT2-LTD EBIKE 3X8 500WH', null, 5, 2],
        ['r2', 'vantro l40a frontlight', 'VANTRO', null, 7],
        ['r3', null, 'MERLOK', 3, 3],
    ];
    const exprs = [
        "ifnull(brand, 'none')",
        "iif(description LIKE '%ebike%', 'ebike', 'other')",
        "iif(description LIKE '%LIGHT%', 'light')",
        "instr(description, 'L40')",
        'min(a, b)',
        'max(a, b, 4)',
        "CASE WHEN instr(ifnull(description, ''), 'CT2') > 0 THEN 'torvel' ELSE ifnull(brand, '?') END",
    ];
    const lite = new Database(':memory:');
    lite.exec('CREATE TABLE t (id TEXT PRIMARY KEY, description TEXT, brand TEXT, a INTEGER, b INTEGER)');
    const ins = lite.prepare('INSERT INTO t VALUES (?, ?, ?, ?, ?)');
    for (const r of rows) ins.run(...r);
    const pg = new PGlite();
    try {
        await pg.exec('CREATE TABLE t (id TEXT PRIMARY KEY, description TEXT, brand TEXT, a BIGINT, b BIGINT)');
        for (const r of rows) await pg.query('INSERT INTO t VALUES ($1, $2, $3, $4, $5)', r);
        for (const expr of exprs) {
            const want = lite.prepare(`SELECT ${expr} AS v FROM t ORDER BY id`).all().map((r) => (r.v === null ? null : String(r.v)));
            const got = (await pg.query(`SELECT ${translateComputedExpr(expr)} AS v FROM t ORDER BY id`)).rows.map((r) => (r.v === null ? null : String(r.v)));
            assert.deepEqual(got, want, expr);
        }
    } finally {
        await pg.close();
        lite.close();
    }
});

const stored = (id, expr, type) => ({ id: `fld_${id}`, key: id, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) } });
const CHAIN = {
    id: 'tbl_chain1',
    key: 'chain',
    fields: [
        { id: 'fld_qty', key: 'qty', type: 'number' },
        { id: 'fld_name', key: 'name', type: 'text' },
        stored('dbl', 'qty * 2', 'number'),
        stored('quad', 'dbl * 2', 'number'),
        stored('label', "name || ':' || quad"),
        stored('len', 'length(label)', 'integer'),
    ],
};

test('Postgres: a stored computed field that reads another is written out, cast to the type its column has', () => {
    const fields = CHAIN.fields;
    assert.equal(computedExprFor('dbl * 2', 'sqlite', { fields, key: 'quad' }), 'dbl * 2', 'SQLite reads the generated column itself');
    assert.equal(computedExprFor('dbl * 2', 'pg', { fields, key: 'quad' }), '((qty * 2)::NUMERIC) * 2');
    assert.equal(
        computedExprFor('length(label)', 'pg', { fields, key: 'len' }),
        "length(((name || ':' || ((((qty * 2)::NUMERIC) * 2)::NUMERIC))::TEXT))",
    );
    assert.equal(computedExprFor("'dbl' || \"dbl\"", 'pg', { fields, key: 'x' }), "'dbl' || ((qty * 2)::NUMERIC)", 'a name in a string is not a read');
    assert.equal(computedExprFor('dbl * 2', 'pg'), 'dbl * 2', 'without the fields nothing is written out');
    const circle = [stored('a', 'b + 1', 'number'), stored('b', 'a + 1', 'number')];
    assert.equal(computedExprFor('b + 1', 'pg', { fields: circle, key: 'a' }), '((a + 1)::NUMERIC) + 1', 'a circle stops instead of looping');
    assert.match(ddlForTable(CHAIN, { dialect: 'pg' }), /"quad" NUMERIC GENERATED ALWAYS AS \(\(\(qty \* 2\)::NUMERIC\) \* 2\) STORED/);
    assert.match(ddlForStoredComputedColumn('chain', fields[3], 'pg', fields), /ADD COLUMN IF NOT EXISTS "quad" NUMERIC GENERATED ALWAYS AS \(\(\(qty \* 2\)::NUMERIC\) \* 2\) STORED$/);
    assert.match(ddlForTable(CHAIN, { dialect: 'sqlite' }), /"quad" REAL GENERATED ALWAYS AS \(dbl \* 2\) STORED/);
});

test('a chain of stored computed fields creates and answers the same on both engines', async () => {
    const lite = new Database(':memory:');
    lite.exec(ddlForTable(CHAIN, { dialect: 'sqlite' }));
    lite.prepare('INSERT INTO chain (id, qty, name) VALUES (?, ?, ?)').run('r1', 3, 'box');
    const want = lite.prepare('SELECT dbl, quad, label, len FROM chain').get();
    const pg = new PGlite();
    try {
        await pg.exec(ddlForTable(CHAIN, { dialect: 'pg' }));
        await pg.query('INSERT INTO chain (id, qty, name) VALUES ($1, $2, $3)', ['r1', 3, 'box']);
        const got = (await pg.query('SELECT dbl, quad, label, len FROM chain')).rows[0];
        assert.equal(Number(got.dbl), want.dbl);
        assert.equal(Number(got.quad), want.quad);
        assert.equal(Number(got.len), 'box:12'.length);
        assert.equal(got.label, 'box:12');
        // SQLite renders the REAL 12.0 in text; the number itself is the same.
        assert.equal(want.label, 'box:12.0');
    } finally {
        await pg.close();
        lite.close();
    }
});
