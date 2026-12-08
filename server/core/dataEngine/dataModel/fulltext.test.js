'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Database = require('better-sqlite3');
const { PGlite } = require('@electric-sql/pglite');
const ft = require('./fulltext.mts');

const ROWS = [
    ['r1', 'TORVEL CT2-LTD EBIKE 11SP 500WH + L TL'],
    ['r2', 'VANTRO L40A FRONT LIGHTSET 1PCS'],
    ['r3', 'VANTRO K16A CHAINLOCK'],
    ['r4', null],
];

test('a search value becomes lower-case words of letters and digits, operators and quotes included', () => {
    assert.deepStrictEqual(ft.searchTerms('VANTRO L40A'), ['vantro', 'l40a']);
    assert.deepStrictEqual(ft.searchTerms(`a" OR 1=1; --'x:*`), ['a', 'or', '1', 'x']);
    assert.deepStrictEqual(ft.searchTerms('Café  café'), ['café']);
    assert.deepStrictEqual(ft.searchTerms(''), []);
    assert.deepStrictEqual(ft.searchTerms(null), []);
    assert.strictEqual(ft.searchTerms('a b c d e f g h i j k l m n o').length, ft.MAX_SEARCH_TERMS);
    assert.strictEqual(ft.pgTsQuery([]), null);
    assert.strictEqual(ft.sqliteMatchQuery([]), null);
});

test('names come from the stable ids, so a rename never moves them', () => {
    assert.match(ft.fulltextIndexName('tbl_a', 'fld_b'), /^ixs_[0-9a-f]{16}$/);
    assert.match(ft.fulltextTableName('tbl_a', 'fld_b'), /^_fts_[0-9a-f]{16}$/);
    assert.notStrictEqual(ft.fulltextTableName('tbl_a', 'fld_b'), ft.fulltextTableName('tbl_a', 'fld_c'));
});

test('SQLite: the FTS table finds every word by prefix and follows inserts, updates and deletes', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE "catalogue" (id TEXT PRIMARY KEY, "description" TEXT)');
    const ins = db.prepare('INSERT INTO "catalogue" VALUES (?, ?)');
    ins.run(...ROWS[0]);
    const p = { tableId: 'tbl_x', tableKey: 'catalogue', fieldId: 'fld_d', fieldKey: 'description', dialect: 'sqlite' };
    for (const s of ft.fulltextCreateDdl(p)) db.exec(s);
    for (const s of ft.fulltextCreateDdl(p)) db.exec(s); // a replay is a no-op
    for (const r of ROWS.slice(1)) ins.run(...r);
    const find = (value) => {
        const w = ft.fulltextWhere({ ...p, column: '"description"', value });
        return db.prepare(`SELECT id FROM "catalogue" WHERE ${w.sql} ORDER BY id`).all(...w.params).map((r) => r.id);
    };
    assert.deepStrictEqual(find('vantro l40'), ['r2']);
    assert.deepStrictEqual(find('VANTRO'), ['r2', 'r3']);
    assert.deepStrictEqual(find('ct2-ltd'), ['r1']);
    assert.deepStrictEqual(find(`"x" OR *`), []);
    db.prepare('UPDATE "catalogue" SET "description" = ? WHERE id = ?').run('VANTRO L45A', 'r3');
    assert.deepStrictEqual(find('l45'), ['r3']);
    db.prepare('DELETE FROM "catalogue" WHERE id = ?').run('r2');
    assert.deepStrictEqual(find('vantro'), ['r3']);
    assert.strictEqual(ft.fulltextWhere({ ...p, column: '"description"', value: ' - ' }), null);
    for (const s of ft.fulltextDropDdl(p)) db.exec(s);
    assert.strictEqual(db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE name LIKE '_fts_%'`).get().n, 0);
    ins.run('r9', 'still inserts after the drop');
});

test('Postgres: the GIN index finds every word by prefix, and the query uses the same expression', async () => {
    const pg = new PGlite();
    await pg.exec('CREATE TABLE "catalogue" (id TEXT PRIMARY KEY, "description" TEXT)');
    for (const r of ROWS) await pg.query('INSERT INTO "catalogue" VALUES ($1, $2)', r);
    const p = { tableId: 'tbl_x', tableKey: 'catalogue', fieldId: 'fld_d', fieldKey: 'description', dialect: 'pg' };
    for (const s of ft.fulltextCreateDdl(p)) await pg.exec(s);
    for (const s of ft.fulltextCreateDdl(p)) await pg.exec(s);
    const find = async (value) => {
        const w = ft.fulltextWhere({ ...p, column: '"description"', value });
        const res = await pg.query(`SELECT id FROM "catalogue" WHERE ${w.sql.replace('?', '$1')} ORDER BY id`, w.params);
        return res.rows.map((r) => r.id);
    };
    assert.deepStrictEqual(await find('vantro l40'), ['r2']);
    assert.deepStrictEqual(await find('VANTRO'), ['r2', 'r3']);
    assert.deepStrictEqual(await find('ct2-ltd'), ['r1']);
    assert.deepStrictEqual(await find(`'x' | !y:*`), []);
    await pg.exec('SET enable_seqscan = off');
    const w = ft.fulltextWhere({ ...p, column: '"description"', value: 'vantro' });
    const plan = await pg.query(`EXPLAIN SELECT id FROM "catalogue" WHERE ${w.sql.replace('?', '$1')}`, w.params);
    assert.match(plan.rows.map((r) => r['QUERY PLAN']).join('\n'), new RegExp(ft.fulltextIndexName('tbl_x', 'fld_d')));
    for (const s of ft.fulltextDropDdl(p)) await pg.exec(s);
    await pg.close();
});
