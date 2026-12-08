/**
 * The `search` filter operator on the real engines: SQLite (better-sqlite3 with
 * an FTS5 table) and Postgres (PGlite with a GIN index), both made with
 * fulltextCreateDdl the way the migration planner makes them. The same rows
 * come back through the index, through the contains fallback, in groups, in a
 * relation filter, in an aggregate, in a bulk write and in the search group;
 * and a contains on a number column runs on Postgres.
 *
 * Run: cd server && node --test core/dataEngine/queryCompilerSearch.engines.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qc = require('./queryCompiler');
const bulk = require('./queryCompilerBulk.mts');
const { ddlForTable } = require('./dataModel/ddl');
const { fulltextCreateDdl } = require('./dataModel/fulltext.mts');
const { APP_ENGINES } = require('../../testUtils/appEngines');

const STORES = {
    id: 'tbl_store1',
    key: 'stores',
    fields: [{ id: 'fld_sname', key: 'name', type: 'text', fulltext: true }],
};
const CATALOGUE = {
    id: 'tbl_cat001',
    key: 'catalogue',
    fields: [
        { id: 'fld_desc', key: 'description', type: 'text', fulltext: true },
        { id: 'fld_note', key: 'note', type: 'text' },
        { id: 'fld_cost', key: 'cost', type: 'number' },
        { id: 'fld_on', key: 'active', type: 'bool' },
        { id: 'fld_store', key: 'store', type: 'relation', relation: { table: 'tbl_store1' } },
    ],
};
const ALL = { where: '1=1', params: [] };
const ROWS = [
    ['p1', 'TORVEL CT2-LTD EBIKE 11SP 500WH + L TL', 'boxed', 120, true, 's1'],
    ['p2', 'VANTRO L40A FRONT LIGHTSET 1PCS', 'loose vantro item', 35.5, false, 's2'],
    ['p3', 'VANTRO K16A CHAINLOCK', null, 12, true, 's2'],
    ['p4', null, 'l40a spare', 7, false, 's1'],
];

async function setUp(engine) {
    const dialect = engine.dialect;
    for (const table of [STORES, CATALOGUE]) {
        await engine.exec(ddlForTable(table, { dialect }));
        const field = table.fields[0];
        for (const s of fulltextCreateDdl({ tableId: table.id, tableKey: table.key, fieldId: field.id, fieldKey: field.key, dialect })) await engine.exec(s);
    }
    const insert = async (table, values, id) => {
        const ins = qc.compileInsert(table, values, { createdBy: 'u1', orgId: 'o1', dialect, id });
        await engine.query(ins.sql, ins.params);
    };
    await insert(STORES, { name: 'Northside Store' }, 's1');
    await insert(STORES, { name: 'Harbour Outlet' }, 's2');
    for (const [id, description, note, cost, active, store] of ROWS) await insert(CATALOGUE, { description, note, cost, active, store }, id);
}

async function ids(engine, opts, relationRead) {
    const c = qc.compileRecordList(CATALOGUE, { ...opts, limit: 50, dialect: engine.dialect }, ALL, relationRead);
    const { rows } = await engine.query(c.sql, c.params);
    return rows.map((r) => r.id).sort();
}

const search = (field, value) => ({ field, op: 'search', value });

for (const [name, make] of APP_ENGINES) {
    test(`${name}: search finds every word, through the index and through the fallback`, async () => {
        const engine = make();
        try {
            await setUp(engine);
            const ids0 = (await ids(engine, {})).length;
            assert.strictEqual(ids0, 4, 'the rows are in');
            assert.deepStrictEqual(await ids(engine, { filters: [search('description', 'vantro l40')] }), ['p2']);
            assert.deepStrictEqual(await ids(engine, { filters: [search('description', 'VANTRO')] }), ['p2', 'p3']);
            assert.deepStrictEqual(await ids(engine, { filters: [search('description', 'ct2-ltd')] }), ['p1']);
            assert.deepStrictEqual(await ids(engine, { filters: [search('description', `"x" OR * 'y':*`)] }), []);
            // The fallback: every word somewhere in the column, also inside a word.
            assert.deepStrictEqual(await ids(engine, { filters: [search('note', 'VANTRO loose')] }), ['p2']);
            assert.deepStrictEqual(await ids(engine, { filters: [search('note', 'oxe')] }), ['p1']);
            // No word: no filter.
            assert.deepStrictEqual(await ids(engine, { filters: [search('description', ' - ')] }), ['p1', 'p2', 'p3', 'p4']);
            assert.deepStrictEqual(await ids(engine, { filters: [search('note', '')] }), ['p1', 'p2', 'p3', 'p4']);
            // A number column: the fallback casts it on Postgres.
            assert.deepStrictEqual(await ids(engine, { filters: [search('cost', '35')] }), ['p2']);
        } finally {
            await engine.close();
        }
    });

    test(`${name}: search keeps its meaning in any, all and not groups and through a relation`, async () => {
        const engine = make();
        try {
            await setUp(engine);
            assert.deepStrictEqual(await ids(engine, { filters: [{ not: search('description', 'vantro') }] }), ['p1', 'p4']);
            assert.deepStrictEqual(await ids(engine, { filters: [{ any: [search('description', 'torvel'), search('note', 'spare')] }] }), ['p1', 'p4']);
            assert.deepStrictEqual(await ids(engine, { filters: [{ all: [search('description', 'vantro'), { field: 'cost', op: 'lt', value: 20 }] }] }), ['p3']);
            assert.deepStrictEqual(await ids(engine, { filters: [search('description', 'vantro'), search('note', 'item')] }), ['p2']);
            const related = { store: { tableMeta: STORES, accessFilter: ALL } };
            assert.deepStrictEqual(await ids(engine, { filters: [search('store.name', 'northside')] }, { related }), ['p1', 'p4']);
            assert.deepStrictEqual(await ids(engine, { filters: [{ not: search('store.name', 'harbour out') }] }, { related }), ['p1', 'p4']);
        } finally {
            await engine.close();
        }
    });

    test(`${name}: search in an aggregate, a count and a bulk write`, async () => {
        const engine = make();
        try {
            await setUp(engine);
            const agg = qc.compileAggregate(CATALOGUE, { filters: [search('description', 'vantro')], aggregates: [{ fn: 'count', as: 'n' }, { fn: 'sum', field: 'cost', as: 's' }], dialect: engine.dialect }, ALL);
            const { rows } = await engine.query(agg.sql, agg.params);
            assert.strictEqual(Number(rows[0].n), 2);
            assert.strictEqual(Number(rows[0].s), 47.5);
            const count = qc.compileRecordCount(CATALOGUE, { filters: [search('note', 'l40a')], dialect: engine.dialect }, ALL);
            assert.strictEqual(Number((await engine.query(count.sql, count.params)).rows[0].total), 1);
            const upd = bulk.compileUpdateMatching(CATALOGUE, { note: 'checked' }, [search('description', 'k16a')], ALL, { dialect: engine.dialect });
            await engine.query(upd.sql, upd.params);
            assert.deepStrictEqual(await ids(engine, { filters: [{ field: 'note', op: 'eq', value: 'checked' }] }), ['p3']);
            const del = bulk.compileDeleteMatching(CATALOGUE, [search('description', 'torvel')], ALL, { dialect: engine.dialect });
            await engine.query(del.sql, del.params);
            assert.deepStrictEqual(await ids(engine, {}), ['p2', 'p3', 'p4']);
            // The index followed the delete.
            assert.deepStrictEqual(await ids(engine, { filters: [search('description', 'ebike')] }), []);
        } finally {
            await engine.close();
        }
    });

    test(`${name}: the search group uses the index when every field has one, and runs on number columns`, async () => {
        const engine = make();
        try {
            await setUp(engine);
            assert.deepStrictEqual(await ids(engine, { search: { value: 'vantro l40', fields: ['description'] } }), ['p2']);
            // Mixed: today's contains of the whole value in any field.
            assert.deepStrictEqual(await ids(engine, { search: { value: 'l40a', fields: ['description', 'note'] } }), ['p2', 'p4']);
            assert.deepStrictEqual(await ids(engine, { search: { value: '12', fields: ['note', 'cost'] } }), ['p1', 'p3']);
            assert.deepStrictEqual(await ids(engine, { filters: [{ field: 'cost', op: 'contains', value: '.5' }] }), ['p2']);
            assert.deepStrictEqual(await ids(engine, { filters: [{ field: 'active', op: 'startsWith', value: engine.dialect === 'pg' ? 'tr' : '1' }] }), ['p1', 'p3']);
            assert.deepStrictEqual(await ids(engine, { filters: [{ field: 'created_at', op: 'contains', value: '20' }] }), ['p1', 'p2', 'p3', 'p4']);
        } finally {
            await engine.close();
        }
    });
}
