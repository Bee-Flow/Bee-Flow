'use strict';

/**
 * The one expression parser of the data engine: what it reads, what it refuses, its bounds, and
 * the SQL of a tree (division never fails, text is bound, a name is the caller's).
 *
 * Run: cd server && node --test core/dataEngine/exprTree.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { parseExpr, namesIn, exprToSql, NUMERIC_FUNCTIONS } = require('./exprTree.mts');

const numeric = { functions: NUMERIC_FUNCTIONS };
const cols = (path) => (path.length === 1 ? { sql: `"${path[0]}"`, params: [] } : null);

test('reads arithmetic with the usual precedence', () => {
    const r = parseExpr('price * quantity - 2 / (1 + discount)', numeric);
    assert.ok(r.ok);
    assert.deepEqual(namesIn(r.node), ['price', 'quantity', 'discount']);
    assert.equal(exprToSql(r.node, cols).sql,
        '(("price" * "quantity") - (CAST(2 AS double precision) / NULLIF(CAST((1 + "discount") AS double precision), 0)))');
});

test('CASE WHEN, comparisons, logic and the listed functions', () => {
    const r = parseExpr('CASE WHEN a >= 10 and not b = 0 THEN round(a / b, 2) ELSE coalesce(a, 0) END', numeric);
    assert.ok(r.ok, r.error);
    const sql = exprToSql(r.node, cols).sql;
    assert.match(sql, /^\(CASE WHEN \(\("a" >= 10\) AND \(NOT \("b" = 0\)\)\) THEN CAST\(ROUND/);
    assert.match(sql, /ELSE COALESCE\("a", 0\) END\)$/);
});

test('refuses what the caller did not allow, with a sentence', () => {
    assert.match(parseExpr('upper(name)', numeric).error, /not a function here/);
    assert.match(parseExpr("'x'", numeric).error, /text value is not allowed/);
    assert.match(parseExpr('klant.regio', numeric).error, /path/);
    assert.match(parseExpr('a ; drop', numeric).error, /not part of an expression/);
    assert.match(parseExpr('round(1, 2, 3)', numeric).error, /takes 1 to 2 argument/);
    assert.match(parseExpr('CASE END', numeric).error, /at least one WHEN/);
    assert.match(parseExpr('1 +', numeric).error, /unexpected/);
    assert.match(parseExpr('', numeric).error, /empty/);
    assert.match(parseExpr('12abc', numeric).error, /runs into a name/);
});

test('every tree is bounded in length, depth and parts', () => {
    assert.match(parseExpr('a+'.repeat(1500) + 'a', numeric).error, /longer than/);
    assert.match(parseExpr('('.repeat(40) + 'a' + ')'.repeat(40), numeric).error, /nests deeper/);
    assert.match(parseExpr(Array(300).fill('a').join(' + '), { ...numeric, maxLength: 100000 }).error, /more than 400 \(STUDIO_MEASURE_EXPR_MAX_NODES on this installation\) parts/);
});

test('the bounds are settings; 0 is the hard ceiling, never no bound, because they stop a runaway parse', (t) => {
    t.after(() => { delete process.env.STUDIO_MEASURE_EXPR_MAX_DEPTH; delete process.env.STUDIO_MEASURE_EXPR_MAX_LENGTH; });
    const deep = (n) => '('.repeat(n) + 'a' + ')'.repeat(n);
    process.env.STUDIO_MEASURE_EXPR_MAX_DEPTH = '4';
    assert.match(parseExpr(deep(6), numeric).error, /nests deeper than 4 \(STUDIO_MEASURE_EXPR_MAX_DEPTH on this installation\) levels/);
    // Each bracket is several levels of the grammar: 100 levels hold 11 brackets.
    process.env.STUDIO_MEASURE_EXPR_MAX_DEPTH = '100';
    assert.equal(parseExpr(deep(11), numeric).ok, true);
    process.env.STUDIO_MEASURE_EXPR_MAX_DEPTH = '0';
    process.env.STUDIO_MEASURE_EXPR_MAX_LENGTH = '0';
    assert.equal(parseExpr(deep(31), numeric).ok, true, 'up to the ceiling');
    assert.match(parseExpr(deep(40), numeric).error, /nests deeper than 256/, '0 is the ceiling of 256, not unlimited');
});

test('text is a bound parameter, never part of the SQL text', () => {
    const r = parseExpr("status = 'it''s; drop table x'", { strings: true });
    assert.ok(r.ok);
    const out = exprToSql(r.node, cols);
    assert.equal(out.sql, '("status" = CAST(? AS text))');
    assert.deepEqual(out.params, ["it's; drop table x"]);
});

test('a name the resolver does not know is refused when compiled', () => {
    const r = parseExpr('a + nope', numeric);
    assert.throws(() => exprToSql(r.node, (p) => (p[0] === 'a' ? { sql: '"a"', params: [] } : null)), /unknown name: nope/);
});

test('paths parse where the caller allows them', () => {
    const r = parseExpr('customer.country.name', { paths: true });
    assert.ok(r.ok);
    assert.deepEqual(namesIn(r.node), ['customer.country.name']);
});

test('the SQL runs on Postgres: precedence, CASE, round, and a division by zero is empty', async () => {
    const { newPglite } = require('../../testUtils/pgliteTemplate');
    const pg = await newPglite();
    try {
        const value = async (text, row) => {
            const r = parseExpr(text, numeric);
            assert.ok(r.ok, r.error);
            const out = exprToSql(r.node, cols);
            let n = 0;
            const sql = out.sql.replace(/\?/g, () => `$${++n}`);
            const from = `(SELECT ${Object.entries(row).map(([k, v]) => `CAST(${v} AS double precision) AS "${k}"`).join(', ')}) AS t`;
            const res = await pg.query(`SELECT ${sql} AS v FROM ${from}`, out.params);
            return res.rows[0].v;
        };
        assert.equal(await value('price * quantity - 2 / (1 + discount)', { price: 3, quantity: 4, discount: 1 }), 11);
        assert.equal(await value('7 / 2', { a: 0 }), 3.5);
        assert.equal(await value('a / b', { a: 5, b: 0 }), null);
        assert.equal(await value('CASE WHEN a >= 10 and not b = 0 THEN round(a / b, 2) ELSE coalesce(a, 0) END', { a: 10, b: 3 }), 3.33);
        assert.equal(await value('CASE WHEN a > b THEN 1 ELSE 0 END', { a: 2, b: 1 }), 1);
    } finally {
        await pg.close();
    }
});
