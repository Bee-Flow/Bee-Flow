/**
 * The SQLite idioms of a stored computed expression on Postgres: the rewrite
 * (computedDialectCalls.mts, through computedDialect.translateComputedExpr) and
 * a chain of stored computed fields, which each engine keeps its own way (a
 * generated column on SQLite, a column the table's trigger assigns on Postgres).
 * Each idiom is EXECUTED on SQLite as written and on Postgres (PGlite) as
 * rewritten, over the same rows: the two must answer the same.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/computedDialectCalls.test.js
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

test('CAST(… AS REAL) becomes NUMERIC, COLLATE BINARY the "C" collation', () => {
    assert.equal(rewriteSqliteCalls('round(CAST(a AS REAL) / b, 2)'), 'round(CAST(a AS NUMERIC) / b, 2)');
    assert.equal(rewriteSqliteCalls('cast(a as real)'), 'cast(a as NUMERIC)');
    assert.equal(rewriteSqliteCalls("CAST(a AS TEXT) || 'AS REAL)'"), "CAST(a AS TEXT) || 'AS REAL)'", 'other types and strings are left alone');
    assert.equal(rewriteSqliteCalls('real * 2'), 'real * 2', 'a column of that name is no type');
    assert.equal(rewriteSqliteCalls("a < 'B' COLLATE BINARY"), `a < 'B' COLLATE "C"`);
});

test('COLLATE NOCASE on a comparison of two values becomes lower() on both sides', () => {
    assert.equal(rewriteSqliteCalls("brand = 'vantro' COLLATE NOCASE"), "lower(brand) = lower('vantro')");
    assert.equal(rewriteSqliteCalls('a COLLATE NOCASE <> b'), 'lower(a) <> lower(b)');
    assert.equal(rewriteSqliteCalls('a collate nocase >= b collate nocase'), 'lower(a) >= lower(b)');
    assert.equal(
        rewriteSqliteCalls("CASE WHEN trim(a) = ifnull(b, '') COLLATE NOCASE AND c = d THEN 1 ELSE 0 END"),
        "CASE WHEN lower(trim(a)) = lower(coalesce(b, '')) AND c = d THEN 1 ELSE 0 END",
        'a call is a value, and its own rewrite still happens',
    );
    assert.equal(rewriteSqliteCalls("iif((a = b COLLATE NOCASE), 'same', 'other')"), "(CASE WHEN (lower(a) = lower(b)) THEN 'same' ELSE 'other' END)");
    assert.equal(rewriteSqliteCalls("'a = b COLLATE NOCASE'"), "'a = b COLLATE NOCASE'");
});

test('COLLATE NOCASE anywhere in the operands of a comparison folds both sides; on LIKE and after IN it does nothing and goes', () => {
    // SQLite lets the collation of any value of an operand decide the comparison.
    assert.equal(rewriteSqliteCalls('a || b = c COLLATE NOCASE'), 'lower(a || b) = lower(c)');
    assert.equal(rewriteSqliteCalls('a = b COLLATE NOCASE || c'), 'lower(a) = lower(b || c)');
    assert.equal(rewriteSqliteCalls("a COLLATE NOCASE || '-' || b <> upper(c) || 'x'"), "lower(a || '-' || b) <> lower(upper(c) || 'x')");
    assert.equal(rewriteSqliteCalls('1 + (a = b COLLATE NOCASE)'), '1 + (lower(a) = lower(b))');
    // The value on the left of IN decides how the list is compared.
    assert.equal(rewriteSqliteCalls("brand COLLATE NOCASE IN ('vantro', other)"), "lower(brand) IN (lower('vantro'), lower(other))");
    assert.equal(rewriteSqliteCalls("iif(brand COLLATE NOCASE NOT IN ('vantro', 'torvel'), 1, 0)"), "(CASE WHEN lower(brand) NOT IN (lower('vantro'), lower('torvel')) THEN 1 ELSE 0 END)");
    // After the list it is the collation of the outcome, which SQLite compares nothing with.
    assert.equal(rewriteSqliteCalls("a IN ('x', 'y') COLLATE NOCASE"), "a IN ('x', 'y')");
    // SQLite's LIKE does not look at a collation.
    assert.equal(rewriteSqliteCalls("a LIKE 'van%' COLLATE NOCASE"), "a ILIKE 'van%'");
    assert.equal(rewriteSqliteCalls("a COLLATE NOCASE NOT LIKE b || '%' AND c = d"), "a NOT ILIKE b || '%' AND c = d");
    assert.equal(rewriteSqliteCalls("a COLLATE NOCASE LIKE '10!%%' ESCAPE '!'"), "a ILIKE '10!%%' ESCAPE '!'");
    assert.equal(rewriteSqliteCalls("a LIKE '10!%%' ESCAPE '!' COLLATE NOCASE"), "a ILIKE '10!%%' ESCAPE '!' COLLATE NOCASE", 'on the escape character: not an operand of LIKE');
    // Anything else is left as written, for Postgres to refuse by name: a value on its own, another
    // collation in the same comparison (the left one wins in SQLite), a list item, BETWEEN, inside a call.
    for (const expr of [
        'a COLLATE NOCASE', 'a = b COLLATE RTRIM', 'a COLLATE BINARY = b COLLATE NOCASE', "a IN ('x' COLLATE NOCASE, 'y')",
        "a BETWEEN 'a' AND 'b' COLLATE NOCASE", "upper(a COLLATE NOCASE) = 'X'", 'a < b = c COLLATE NOCASE',
    ]) {
        assert.equal(rewriteSqliteCalls(expr).replace('COLLATE BINARY', 'COLLATE "C"'), expr.replace('COLLATE BINARY', 'COLLATE "C"'));
    }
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
        "iif(brand = 'vantro' COLLATE NOCASE, 'vantro', 'other')",
        "CASE WHEN brand COLLATE NOCASE <> 'MERLOK' THEN 'not merlok' ELSE 'merlok or none' END",
        "iif('a' < 'B' COLLATE BINARY, 'before', 'after')",
        "iif(brand || '-' || a = 'vantro-' || a COLLATE NOCASE, 'same', 'other')",
        "iif(brand = 'MERLO' COLLATE NOCASE || 'k', 'merlok', 'other')",
        "iif(brand COLLATE NOCASE IN ('vantro', 'torvel'), 'known', 'unknown')",
        "iif(brand COLLATE NOCASE NOT IN ('vantro', 'torvel'), 'other', 'ours')",
        "iif(brand IN ('vantro', 'merlok') COLLATE NOCASE, 'listed', 'not listed')",
        "iif(description LIKE '%EBIKE%' COLLATE NOCASE, 'ebike', 'other')",
        "iif(brand COLLATE NOCASE NOT LIKE 'van%', 'not vantro', 'vantro')",
        "iif(round(CAST(a AS REAL) / b, 2) = 2.5, 'two and a half', 'other')",
        "iif(CAST(a AS REAL) / 2 > 1.4, 'more', 'less')",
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

test('a stored computed field that reads another reads its column on both engines; Postgres gets plain columns and a trigger', () => {
    const fields = CHAIN.fields;
    assert.equal(computedExprFor('dbl * 2', 'sqlite'), 'dbl * 2');
    assert.equal(computedExprFor('dbl * 2', 'pg'), 'dbl * 2', 'nothing is written out');
    const pg = ddlForTable(CHAIN, { dialect: 'pg' });
    assert.ok(!pg.includes('GENERATED ALWAYS'));
    assert.match(pg, /\n {2}"quad" NUMERIC,\n/);
    assert.match(pg, /NEW\."quad" := CAST\(\(NEW\."dbl" \* 2\) AS NUMERIC\);\nNEW\."label" := CAST\(\(NEW\."name" \|\| ':' \|\| NEW\."quad"\) AS TEXT\);/);
    assert.equal(ddlForStoredComputedColumn('chain', fields[3], 'pg'), 'ALTER TABLE "chain" ADD COLUMN IF NOT EXISTS "quad" NUMERIC');
    assert.match(ddlForTable(CHAIN, { dialect: 'sqlite' }), /"quad" REAL GENERATED ALWAYS AS \(dbl \* 2\) STORED/);
    assert.equal(ddlForStoredComputedColumn('chain', fields[3], 'sqlite'), 'ALTER TABLE "chain" ADD COLUMN "quad" REAL GENERATED ALWAYS AS (dbl * 2) VIRTUAL');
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
