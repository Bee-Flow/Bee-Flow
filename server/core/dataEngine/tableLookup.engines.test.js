/**
 * The table lookup core (tableLookup.mts) on the real engines: SQLite
 * (better-sqlite3 with an FTS5 table) and Postgres (PGlite with a GIN index),
 * each made with fulltextCreateDdl the way the migration planner makes it.
 * A synthetic price list of 2,000 rows with one word-search description.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/tableLookup.engines.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qc = require('./queryCompiler');
const L = require('./tableLookup.mts');
const { ddlForTable } = require('./dataModel/ddl');
const { fulltextCreateDdl } = require('./dataModel/fulltext.mts');
const { APP_ENGINES } = require('../../testUtils/appEngines');

const PRICES = {
    id: 'tbl_plist1',
    key: 'price_list',
    fields: [
        { id: 'fld_code', key: 'code', type: 'text', indexed: true },
        { id: 'fld_desc', key: 'description', type: 'text', fulltext: true },
        { id: 'fld_unit', key: 'unit', type: 'select', options: ['pc', 'm', 'box'] },
        { id: 'fld_price', key: 'price', type: 'number' },
    ],
};
const ALL = { where: '1=1', params: [] };
const MINE = { where: '"created_by" = ?', params: ['user-1'] };
const UNITS = ['pc', 'm', 'box'];
const BRANDS = ['ALPHA', 'BRAVO', 'CORVO', 'DELTA'];
const ROWS = 2000;

async function seed(engine) {
    const dialect = engine.dialect;
    await engine.exec(ddlForTable(PRICES, { dialect }));
    const f = PRICES.fields[1];
    for (const s of fulltextCreateDdl({ tableId: PRICES.id, tableKey: PRICES.key, fieldId: f.id, fieldKey: f.key, dialect })) await engine.exec(s);
    await engine.exec('BEGIN');
    for (let i = 0; i < ROWS; i++) {
        const brand = BRANDS[i % BRANDS.length];
        const values = {
            code: `C-${String(i).padStart(5, '0')}`,
            description: `${brand} SWITCH TYPE${i % 50} SERIES ${i % 7}`,
            unit: UNITS[i % 3],
            price: (i % 100) + 0.5,
        };
        const ins = qc.compileInsert(PRICES, values, { createdBy: i % 10 === 0 ? 'user-1' : 'user-2', orgId: 'org-1', dialect, id: `r${i}` });
        await engine.query(ins.sql, ins.params);
    }
    // The row an order line names with its words in another order.
    const special = qc.compileInsert(PRICES, { code: 'X-1', description: 'HACO 30MA B16A RESIDUAL BREAKER', unit: 'pc', price: 35.5 },
        { createdBy: 'user-2', orgId: 'org-1', dialect, id: 'special' });
    await engine.query(special.sql, special.params);
    await engine.exec('COMMIT');
}

function targetFor(engine, access = ALL) {
    return {
        table: { id: PRICES.id, name: 'Price list' },
        tableMeta: PRICES,
        accessFilter: access,
        dialect: engine.dialect,
        columns: PRICES.fields.map((f) => f.key),
        query: (sql, params) => engine.query(sql, params),
    };
}

const CAPS = L.chatLookupCaps();

for (const [name, make] of APP_ENGINES) {
    test(`${name}: the table lookup core on 2,000 rows`, async (t) => {
        const engine = make();
        try {
            await seed(engine);
            const target = targetFor(engine);

            await t.test('words in any order, as word starts, through the word-search column', async () => {
                const { output } = await L.lookup(target, { search: 'B16A HACO' }, CAPS);
                assert.deepStrictEqual(output.results.map((r) => r.row_id), ['special']);
                assert.deepStrictEqual(output.searched_fields, ['description']);
                const prefix = await L.lookup(target, { search: 'hac b16' }, CAPS);
                assert.deepStrictEqual(prefix.output.results.map((r) => r.code), ['X-1']);
            });

            await t.test('an eq lookup on the indexed code', async () => {
                const { output } = await L.lookup(target, { filters: [{ field: 'code', op: 'eq', value: 'C-00042' }] }, CAPS);
                assert.strictEqual(output.returned, 1);
                assert.strictEqual(output.results[0].description, 'CORVO SWITCH TYPE42 SERIES 0');
                assert.strictEqual(output.total, 1);
            });

            await t.test('fields returns only the asked keys', async () => {
                const { output } = await L.lookup(target, { search: 'haco', fields: ['code', 'price'] }, CAPS);
                assert.deepStrictEqual(Object.keys(output.results[0]).sort(), ['code', 'price', 'row_id']);
            });

            await t.test('total is exact below the cap and capped above it', async () => {
                const exact = await L.lookup(target, { search: 'alpha type0', limit: 2 }, CAPS);
                // ALPHA rows are i % 4 == 0; TYPE0 is i % 50 == 0, so i % 100 == 0: 20 rows.
                assert.strictEqual(exact.output.total, 20);
                assert.strictEqual(exact.output.has_more, true);
                assert.ok(!exact.output.total_capped);
                const broad = await L.lookup(target, { search: 'switch' }, CAPS);
                assert.strictEqual(broad.output.total, 2000);
                assert.ok(!broad.output.total_capped);
                process.env.TABLE_LOOKUP_COUNT_CAP = '1000';
                try {
                    const capped = await L.lookup(target, { search: 'switch' }, CAPS);
                    assert.strictEqual(capped.output.total, 1000);
                    assert.strictEqual(capped.output.total_capped, true);
                } finally {
                    delete process.env.TABLE_LOOKUP_COUNT_CAP;
                }
            });

            await t.test('a batch of lookups returns flat rows with their lookup index', async () => {
                const lookups = ['C-00001', 'C-00002', 'C-00003', 'C-00004', 'C-00005']
                    .map((code) => ({ filters: [{ field: 'code', op: 'eq', value: code }] }));
                const { output } = await L.lookup(target, { lookups, fields: ['code'] }, CAPS);
                assert.deepStrictEqual(output.results.map((r) => [r.lookup, r.code]),
                    [[0, 'C-00001'], [1, 'C-00002'], [2, 'C-00003'], [3, 'C-00004'], [4, 'C-00005']]);
                assert.strictEqual(output.lookups.length, 5);
                assert.ok(output.lookups.every((l) => l.returned === 1 && l.total === 1));
            });

            await t.test('distinct gives the top values with counts under the same filter', async () => {
                const { output } = await L.lookup(target, { distinct: 'unit', search: 'delta' }, CAPS);
                const counts = Object.fromEntries(output.values.map((v) => [v.value, Number(v.count)]));
                assert.deepStrictEqual(counts, { pc: 167, m: 167, box: 166 });
            });

            await t.test('the access filter limits the rows and the total', async () => {
                const mine = targetFor(engine, MINE);
                const { output } = await L.lookup(mine, { search: 'alpha type0', limit: 2 }, CAPS);
                // user-1 owns i % 10 == 0; with i % 100 == 0 that is every row of the 20.
                assert.strictEqual(output.total, 20);
                const none = await L.lookup(mine, { search: 'haco b16a' }, CAPS);
                assert.strictEqual(none.output.returned, 0, 'the row of another user is not found');
                assert.strictEqual(none.output.total, 0);
            });
        } finally {
            await engine.close();
        }
    });
}
