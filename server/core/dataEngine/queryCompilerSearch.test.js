/**
 * The `search` filter operator and the pg text casts, as SQL: which shape each
 * case compiles to on SQLite and on Postgres. The engines test next to it runs
 * the same shapes for real.
 *
 * Run: cd server && node --test core/dataEngine/queryCompilerSearch.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qc = require('./queryCompiler');
const ft = require('./dataModel/fulltext.mts');

const TABLE = {
    id: 'tbl_bikes',
    key: 'catalogue',
    fields: [
        { id: 'fld_desc', key: 'description', type: 'text', fulltext: true },
        { id: 'fld_note', key: 'note', type: 'text' },
        { id: 'fld_code', key: 'code', type: 'richtext', fulltext: true },
        { id: 'fld_price', key: 'price', type: 'number' },
        { id: 'fld_on', key: 'active', type: 'bool' },
        { id: 'fld_day', key: 'listed', type: 'date' },
    ],
};
const ALL = { where: '1=1', params: [] };

const where = (/** @type {Record<string, unknown>} */ opts, dialect) => {
    const { sql, params } = qc.compileRecordCount(TABLE, { ...opts, dialect }, ALL);
    return { sql: sql.slice(sql.indexOf('WHERE')), params };
};

test('search on a full-text field reads through the index of that field', () => {
    const filters = [{ field: 'description', op: 'search', value: 'VANTRO L40A' }];
    const lite = where({ filters }, 'sqlite');
    const fts = `"${ft.fulltextTableName('tbl_bikes', 'fld_desc')}"`;
    assert.strictEqual(lite.sql, `WHERE (1=1) AND "id" IN (SELECT "id" FROM ${fts} WHERE ${fts} MATCH ?)`);
    assert.deepStrictEqual(lite.params, ['"vantro"* AND "l40a"*']);
    const pg = where({ filters }, 'pg');
    assert.strictEqual(pg.sql, `WHERE (1=1) AND ${ft.ftsDocumentSql('"description"')} @@ to_tsquery('simple'::regconfig, ?)`);
    assert.deepStrictEqual(pg.params, ["'vantro':* & 'l40a':*"]);
});

test('search on a field without full text is every word as a contains, ANDed', () => {
    const filters = [{ field: 'note', op: 'search', value: 'Vantro  l40%' }];
    const lite = where({ filters }, 'sqlite');
    assert.strictEqual(lite.sql, `WHERE (1=1) AND ("note" LIKE ? ESCAPE '\\' AND "note" LIKE ? ESCAPE '\\')`);
    assert.deepStrictEqual(lite.params, ['%vantro%', '%l40%']);
    const one = where({ filters: [{ field: 'note', op: 'search', value: 'vantro' }] }, 'pg');
    assert.strictEqual(one.sql, `WHERE (1=1) AND "note" ILIKE ? ESCAPE '\\'`);
});

test('a search value without a word is no filter at all, on both engines', () => {
    for (const value of ['', '  - ', null, undefined]) {
        for (const dialect of ['sqlite', 'pg']) {
            for (const field of ['description', 'note']) {
                const w = where({ filters: [{ field, op: 'search', value }] }, dialect);
                assert.strictEqual(w.sql, 'WHERE (1=1) AND 1=1', `${field} ${dialect} ${JSON.stringify(value)}`);
                assert.deepStrictEqual(w.params, []);
            }
        }
    }
});

test('a search value that is a list or an object is refused', () => {
    assert.throws(() => where({ filters: [{ field: 'note', op: 'search', value: ['a'] }] }, 'sqlite'), qc.CompileError);
    assert.throws(() => where({ filters: [{ field: 'note', op: 'search', value: { a: 1 } }] }, 'pg'), qc.CompileError);
});

test('search under any and not keeps its group', () => {
    const filters = [{ not: { field: 'description', op: 'search', value: 'vantro' } }, { any: [{ field: 'note', op: 'search', value: 'a b' }, { field: 'price', op: 'gt', value: 1 }] }];
    const pg = where({ filters }, 'pg');
    assert.ok(pg.sql.includes(`NOT COALESCE((${ft.ftsDocumentSql('"description"')} @@ to_tsquery('simple'::regconfig, ?)), FALSE)`), pg.sql);
    assert.ok(pg.sql.includes(`(("note" ILIKE ? ESCAPE '\\' AND "note" ILIKE ? ESCAPE '\\') OR "price" > ?)`), pg.sql);
    assert.deepStrictEqual(pg.params, ["'vantro':*", '%a%', '%b%', 1]);
});

test('search and the text operators cast a non-text column to text on pg, and leave SQLite as it was', () => {
    const cases = [
        [{ field: 'price', op: 'search', value: '12' }, `"price"::text ILIKE ? ESCAPE '\\'`, `"price" LIKE ? ESCAPE '\\'`],
        [{ field: 'price', op: 'contains', value: '12' }, `"price"::text ILIKE ? ESCAPE '\\'`, `"price" LIKE ? ESCAPE '\\'`],
        [{ field: 'active', op: 'startsWith', value: 't' }, `"active"::text ILIKE ? ESCAPE '\\'`, `"active" LIKE ? ESCAPE '\\'`],
        [{ field: 'listed', op: 'endsWith', value: '01' }, `"listed"::text ILIKE ? ESCAPE '\\'`, `"listed" LIKE ? ESCAPE '\\'`],
        [{ field: 'created_at', op: 'contains', value: '2026' }, `"created_at"::text ILIKE ? ESCAPE '\\'`, `"created_at" LIKE ? ESCAPE '\\'`],
        [{ field: 'price', op: 'eq', value: '12', ci: true }, `"price"::text ILIKE ? ESCAPE '\\'`, `"price" LIKE ? ESCAPE '\\'`],
        [{ field: 'price', op: 'notContains', value: '1' }, `("price" IS NULL OR NOT ("price"::text ILIKE ? ESCAPE '\\'))`, `("price" IS NULL OR NOT ("price" LIKE ? ESCAPE '\\'))`],
        [{ field: 'note', op: 'contains', value: 'x' }, `"note" ILIKE ? ESCAPE '\\'`, `"note" LIKE ? ESCAPE '\\'`],
        [{ field: 'id', op: 'startsWith', value: 'r' }, `"id" ILIKE ? ESCAPE '\\'`, `"id" LIKE ? ESCAPE '\\'`],
    ];
    for (const [clause, pgSql, liteSql] of cases) {
        assert.strictEqual(where({ filters: [clause] }, 'pg').sql, `WHERE (1=1) AND ${pgSql}`, JSON.stringify(clause));
        assert.strictEqual(where({ filters: [clause] }, 'sqlite').sql, `WHERE (1=1) AND ${liteSql}`, JSON.stringify(clause));
    }
});

test('the search group uses the full-text index when every searched field has one', () => {
    const both = where({ search: { value: 'vantro l40', fields: ['description', 'code'] } }, 'pg');
    assert.strictEqual(both.sql, `WHERE (1=1) AND (${ft.ftsDocumentSql('"description"')} @@ to_tsquery('simple'::regconfig, ?) OR ${ft.ftsDocumentSql('"code"')} @@ to_tsquery('simple'::regconfig, ?))`);
    assert.deepStrictEqual(both.params, ["'vantro':* & 'l40':*", "'vantro':* & 'l40':*"]);
    const lite = where({ search: { value: 'vantro', fields: ['description'] } }, 'sqlite');
    assert.ok(lite.sql.includes(`MATCH ?`), lite.sql);
});

test('the search group keeps today\'s contains when one field has no full text, or the value has no word', () => {
    const mixed = where({ search: { value: 'vantro l40', fields: ['description', 'note'] } }, 'sqlite');
    assert.strictEqual(mixed.sql, `WHERE (1=1) AND ("description" LIKE ? ESCAPE '\\' OR "note" LIKE ? ESCAPE '\\')`);
    assert.deepStrictEqual(mixed.params, ['%vantro l40%', '%vantro l40%']);
    const noWord = where({ search: { value: '--', fields: ['description'] } }, 'pg');
    assert.strictEqual(noWord.sql, `WHERE (1=1) AND ("description" ILIKE ? ESCAPE '\\')`);
    const number = where({ search: { value: '12', fields: ['note', 'price'] } }, 'pg');
    assert.strictEqual(number.sql, `WHERE (1=1) AND ("note" ILIKE ? ESCAPE '\\' OR "price"::text ILIKE ? ESCAPE '\\')`);
});

test('a full-text flag on a table without ids, or on a field that is not text, falls back to contains', () => {
    const noIds = { key: 'loose', fields: [{ key: 'body', type: 'text', fulltext: true }] };
    const { sql } = qc.compileRecordCount(noIds, { filters: [{ field: 'body', op: 'search', value: 'x' }], dialect: 'sqlite' }, ALL);
    assert.ok(sql.includes(`"body" LIKE ?`), sql);
    const numberFt = { id: 'tbl_n', key: 'n', fields: [{ id: 'fld_n', key: 'n', type: 'number', fulltext: true }] };
    const pg = qc.compileRecordCount(numberFt, { filters: [{ field: 'n', op: 'search', value: '1' }], dialect: 'pg' }, ALL);
    assert.ok(pg.sql.includes(`"n"::text ILIKE ?`), pg.sql);
});

test('a bulk write refuses a search without a word, at any depth, where a read filters nothing', () => {
    const bulk = require('./queryCompilerBulk.mts');
    for (const filters of [[{ field: 'note', op: 'search', value: ' - ' }], [{ any: [{ field: 'description', op: 'search', value: '' }, { field: 'price', op: 'gt', value: 1 }] }]]) {
        assert.throws(() => bulk.compileDeleteMatching(TABLE, filters, ALL, { dialect: 'pg' }), /needs at least one word/);
        assert.throws(() => bulk.compileUpdateIds(TABLE, ['r1'], { note: 'x' }, filters, ALL, { dialect: 'sqlite' }), /needs at least one word/);
    }
    assert.ok(bulk.compileDeleteMatching(TABLE, [{ field: 'note', op: 'search', value: 'x' }], ALL, { dialect: 'pg' }).sql.includes('ILIKE'));
});
