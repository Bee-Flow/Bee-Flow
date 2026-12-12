/**
 * A raw table reads in the order its rows were loaded when no sort is asked (queryCompilerOrder.mts
 * loadOrder), EXECUTED on Postgres through PGlite: the rows come in `_bf_row` order, a row without
 * one (a source that is no file) after them, and walking the pages visits every row once in that
 * order. A sort that names a field still wins, and an ordinary table keeps its default. Raw tables
 * live on Postgres only, so SQLite is checked for the SQL alone: it never names the load column.
 *
 * Run: cd server && node --test core/dataEngine/queryCompiler.loadOrder.exec.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { newPglite } = require('../../testUtils/pgliteTemplate');
const { toDollarParams } = require('../../stores/lib/pgAppEngine');
const { ddlForTable } = require('./dataModel/ddl');
const qc = require('./queryCompiler');

const RAW = { id: 'tbl_raw01', key: 'orders_raw', layer: 'raw', fields: [{ id: 'f1', key: 'ref', type: 'text' }] };
const ALL = { where: '1=1', params: [] };
// The file row each id was loaded from; ids sort apart from it, and two came from a source that writes none.
const LOADED = [['rec_d', 4], ['rec_a', 7], ['rec_z', 2], ['rec_m', null], ['rec_b', 5], ['rec_c', null], ['rec_y', 3]];
const IN_LOAD_ORDER = ['rec_z', 'rec_y', 'rec_d', 'rec_b', 'rec_a', 'rec_c', 'rec_m'];

/** @type {(sql: string, params: unknown[]) => Promise<Array<Record<string, unknown>>>} */
let run;
let close = async () => {};
after(() => close());

test('(setup) a raw table on Postgres with rows loaded out of id order', async () => {
    const pg = newPglite();
    close = () => pg.close();
    await pg.exec(ddlForTable(RAW, { dialect: 'pg' }));
    run = async (sql, params) => (await pg.query(toDollarParams(sql, params.length), params)).rows;
    for (const [id, row] of LOADED) {
        await run('INSERT INTO "orders_raw" ("id", "created_at", "_bf_key", "_bf_hash", "_bf_run", "_bf_row", "ref") VALUES (?, NOW(), ?, \'h\', 1, ?, ?)', [id, id, row, `ORD-${row}`]);
    }
});

test('without a sort a raw table reads in load order, page by page, every row once', async () => {
    const one = qc.compileRecordList(RAW, { limit: 100, dialect: 'pg' }, ALL);
    assert.deepStrictEqual((await run(one.sql, one.params)).map((r) => r.id), IN_LOAD_ORDER);
    const emptyOrder = qc.compileRecordList(RAW, { limit: 100, orderBy: [], dialect: 'pg' }, ALL);
    assert.deepStrictEqual((await run(emptyOrder.sql, emptyOrder.params)).map((r) => r.id), IN_LOAD_ORDER, 'an empty orderBy asks for no order');
    const seen = [];
    let cursor = null;
    for (let page = 0; page < 10; page += 1) {
        const c = qc.compileRecordList(RAW, { limit: 2, cursor, dialect: 'pg' }, ALL);
        const rows = await run(c.sql, c.params);
        seen.push(...rows.slice(0, c.limit).map((r) => r.id));
        if (rows.length <= c.limit) break;
        cursor = qc.nextCursor(c, rows[c.limit - 1]);
    }
    assert.deepStrictEqual(seen, IN_LOAD_ORDER);
});

test('walking a whole raw table (the export) reads every row once in load order, rows without a file row included', async () => {
    const { recordPages } = require('./recordPages.mts');
    const seen = [];
    let pages = 0;
    for await (const page of recordPages(RAW, { pageRows: 2, dialect: 'pg' }, ALL, async (sql, params) => ({ rows: await run(sql, params) }))) {
        seen.push(...page.map((r) => r.id));
        pages += 1;
        if (pages > 10) break; // a cursor of the wrong kind reads page one for ever
    }
    assert.deepStrictEqual(seen, IN_LOAD_ORDER);
    assert.strictEqual(pages, 4);
});

test('the load order has an index of its own, so a page of a large raw table is no sort of the whole table', async () => {
    const page = qc.compileRecordList(RAW, { limit: 2, dialect: 'pg' }, ALL);
    await run('SET enable_seqscan = off', []);
    const plan = (await run(`EXPLAIN ${page.sql}`, page.params)).map((r) => r['QUERY PLAN']).join('\n');
    await run('SET enable_seqscan = on', []);
    assert.match(plan, /Index Scan using "?ix_tbl_raw01_load"?/, plan);
    assert.doesNotMatch(plan, /Sort/, plan);
});

test('a sort that names a field wins; an ordinary table and SQLite keep their default', async () => {
    const sorted = qc.compileRecordList(RAW, { limit: 100, sort: { field: 'ref', dir: 'desc' }, dialect: 'pg' }, ALL);
    assert.doesNotMatch(sorted.sql, /_bf_row/);
    assert.deepStrictEqual((await run(sorted.sql, sorted.params)).map((r) => r.ref).slice(0, 3), ['ORD-null', 'ORD-null', 'ORD-7']);
    const plain = { ...RAW, layer: undefined };
    assert.match(qc.compileRecordList(plain, { limit: 10, dialect: 'pg' }, ALL).sql, /ORDER BY "created_at" DESC, "id" DESC/);
    assert.doesNotMatch(qc.compileRecordList(RAW, { limit: 10, dialect: 'sqlite' }, ALL).sql, /_bf_row/);
});
