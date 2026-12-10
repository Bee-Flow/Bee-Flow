/**
 * The table lookup on the real engines (SQLite, Postgres via PGlite) beyond rows:
 * describe, find_values, aggregate, an empty answer as feedback (case-free retry,
 * nearest values), filters through a relation and a details table, relation names
 * in the rows and derived empties as "null (not found)". A neutral bike shop: a
 * price list of bikes, the brands they point at, and a details table of sizes.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/tableLookup.ops.engines.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qc = require('./queryCompiler');
const L = require('./tableLookup.mts');
const { ddlForTable } = require('./dataModel/ddl');
const { APP_ENGINES } = require('../../testUtils/appEngines');

const BRANDS = {
    id: 'tbl_brands1', key: 'brands', name: 'Brands',
    fields: [
        { id: 'fld_bname', key: 'name', type: 'text', unique: true },
        { id: 'fld_country', key: 'country', type: 'text' },
    ],
};
const BIKES = {
    id: 'tbl_bikes1', key: 'bikes', name: 'Bikes',
    fields: [
        { id: 'fld_code', key: 'code', type: 'text', unique: true },
        { id: 'fld_desc', key: 'description', type: 'text', description: 'The supplier\'s line of text' },
        { id: 'fld_brand', key: 'brand', type: 'relation', relation: { table: 'tbl_brands1', displayField: 'name' } },
        { id: 'fld_kind', key: 'kind', type: 'select', options: ['city', 'mountain', 'race'] },
        { id: 'fld_price', key: 'price', type: 'number', display: { unit: 'EUR' } },
        { id: 'fld_gears', key: 'gears', type: 'number' },
    ],
};
const SIZES = {
    id: 'tbl_sizes1', key: 'bike_sizes', name: 'Bike sizes',
    fields: [
        { id: 'fld_bike', key: 'bike', type: 'relation', unique: true, relation: { table: 'tbl_bikes1', onDelete: 'cascade' } },
        { id: 'fld_frame', key: 'frame_cm', type: 'number' },
    ],
};
const ALL = { where: '1=1', params: [] };
const NAMES = [['TORVEL', 'NL'], ['VANTRO', 'DE'], ['MERLOK', 'BE']];
const KINDS = ['city', 'mountain', 'race'];

async function seed(engine) {
    const dialect = engine.dialect;
    for (const t of [BRANDS, BIKES, SIZES]) await engine.exec(ddlForTable(t, { dialect }));
    const ins = async (table, values, id) => {
        const c = qc.compileInsert(table, values, { createdBy: 'u1', orgId: 'o1', dialect, id });
        await engine.query(c.sql, c.params);
    };
    for (const [i, [name, country]] of NAMES.entries()) await ins(BRANDS, { name, country }, `br${i}`);
    for (let i = 0; i < 60; i++) {
        const brand = i % 3;
        // Every fifth bike's gears were not found in its text: the derived column is empty.
        const gears = i % 5 === 0 ? null : 3 + (i % 4) * 4;
        await ins(BIKES, {
            code: `BK-${String(i).padStart(3, '0')}`,
            description: `${NAMES[brand][0]} ${KINDS[i % 3].toUpperCase()} ${gears ? `${gears}SPD` : 'SINGLE'} FRAME ${48 + (i % 4) * 2}`,
            brand: `br${brand}`, kind: KINDS[i % 3], price: 300 + i * 10, gears,
        }, `b${i}`);
        if (i < 40) await ins(SIZES, { bike: `b${i}`, frame_cm: 48 + (i % 4) * 2 }, `s${i}`);
    }
}

function targetFor(engine, over = {}) {
    return {
        table: { id: BIKES.id, name: 'Bikes' },
        tableMeta: BIKES,
        accessFilter: ALL,
        dialect: engine.dialect,
        columns: [...BIKES.fields.map((f) => f.key), 'size.frame_cm'],
        query: (sql, params) => engine.query(sql, params),
        related: { brand: { tableMeta: BRANDS, accessFilter: ALL, name: 'Brands' } },
        details: { prefix: 'size', tableMeta: SIZES, accessFilter: ALL, link: 'bike', name: 'Bike sizes' },
        derived: { gears: { kind: 'regex', from: 'description' } },
        ...over,
    };
}

const CAPS = L.chatLookupCaps();

for (const [name, make] of APP_ENGINES) {
    test(`${name}: describe, find_values, aggregate, feedback, relations and details`, async (t) => {
        const engine = make();
        try {
            await seed(engine);
            const target = targetFor(engine);

            await t.test('aggregate counts and sums in the database, per group, with relation names', async () => {
                const count = await L.lookup(target, { aggregate: { op: 'count' } }, CAPS);
                assert.strictEqual(Number(count.output.aggregate.value), 60);
                const perBrand = await L.lookup(target, { aggregate: { op: 'sum', field: 'price', group_by: ['brand'] } }, CAPS);
                const sums = Object.fromEntries(perBrand.output.aggregate.groups.map((g) => [g.brand, Number(g.value)]));
                // Brand b is i % 3 == b: 20 bikes each, price 300 + 10i.
                assert.deepStrictEqual(sums, { TORVEL: 20 * 300 + 10 * 570, VANTRO: 20 * 300 + 10 * 590, MERLOK: 20 * 300 + 10 * 610 });
                const filtered = await L.lookup(target, { filters: [{ field: 'kind', op: 'eq', value: 'race' }], aggregate: { op: 'max', field: 'price' } }, CAPS);
                assert.strictEqual(Number(filtered.output.aggregate.value), 300 + 59 * 10);
            });

            await t.test('find_values lists the stored values that hold a term, per column', async () => {
                const { output } = await L.lookup(target, { find_values: { terms: ['mount'] } }, CAPS);
                assert.deepStrictEqual(output.find_values.values.filter((v) => v.column === 'kind'), [{ column: 'kind', value: 'mountain', rows: 20 }]);
                const none = await L.lookup(target, { find_values: { terms: ['carbon'], columns: ['kind'] } }, CAPS);
                assert.deepStrictEqual(none.output.find_values.values, []);
                assert.match(none.output.notes[0], /No stored value of kind holds "carbon"/);
            });

            await t.test('describe profiles the columns live when no profile source is given', async () => {
                const { output } = await L.lookup(targetFor(engine, { details: null, columns: BIKES.fields.map((f) => f.key) }), { describe: true }, CAPS);
                assert.strictEqual(output.describe.rows, 60);
                const byKey = Object.fromEntries(output.describe.columns.map((c) => [c.column.split(' ')[0], c]));
                assert.strictEqual(byKey.kind.different_values, 3);
                assert.strictEqual(byKey.kind.all_values_listed, true);
                assert.strictEqual(byKey.gears.filled, '80%');
                assert.strictEqual(Number(byKey.price.lowest), 300);
                assert.match(byKey.gears.column, /derived: taken out of description by a pattern; empty = not found/);
                assert.match(byKey.price.column, /in EUR/);
                assert.ok(!byKey.code.values, 'a column of unique codes lists no common values');
            });

            await t.test('an eq that misses only by case finds the rows again, and says so', async () => {
                const { output } = await L.lookup(target, { filters: [{ field: 'code', op: 'eq', value: 'bk-007' }] }, CAPS);
                assert.deepStrictEqual(output.results.map((r) => r.code), ['BK-007']);
                assert.ok(output.notes.some((n) => /without regard to upper and lower case/.test(n)));
            });

            await t.test('an aggregate over an eq that misses by case counts again without case, else lists the nearest values', async () => {
                const { output } = await L.lookup(target, { filters: [{ field: 'code', op: 'eq', value: 'bk-007' }], aggregate: { op: 'count' } }, CAPS);
                assert.strictEqual(Number(output.aggregate.value), 1);
                assert.ok(output.notes.some((n) => /without regard to upper and lower case/.test(n)), JSON.stringify(output.notes));
                const grouped = await L.lookup(target, { filters: [{ field: 'code', op: 'eq', value: 'bk-007' }], aggregate: { op: 'count', group_by: ['kind'] } }, CAPS);
                assert.strictEqual(grouped.output.aggregate.groups.length, 1);
                const none = await L.lookup(target, { filters: [{ field: 'kind', op: 'eq', value: 'mountainbike' }], aggregate: { op: 'sum', field: 'price' } }, CAPS);
                assert.strictEqual(none.output.aggregate.value, null);
                assert.ok(none.output.notes.some((n) => /No row matched/.test(n) && /kind holds/.test(n)), JSON.stringify(none.output.notes));
                const fine = await L.lookup(target, { filters: [{ field: 'kind', op: 'eq', value: 'race' }], aggregate: { op: 'count' } }, CAPS);
                assert.ok(!fine.output.notes, 'a count that found rows says nothing more');
            });

            await t.test('an eq that matches nothing answers the stored values that come closest', async () => {
                const { output } = await L.lookup(target, { filters: [{ field: 'kind', op: 'eq', value: 'mountainbike' }] }, CAPS);
                assert.strictEqual(output.returned, 0);
                assert.ok(output.notes.some((n) => /No row matched/.test(n) && /kind holds/.test(n)), JSON.stringify(output.notes));
                const typo = await L.lookup(target, { filters: [{ field: 'kind', op: 'in', value: ['mount'] }] }, CAPS);
                assert.ok(typo.output.notes.some((n) => /"mountain" \(20\)/.test(n)), JSON.stringify(typo.output.notes));
            });

            await t.test('a filter through the relation, and the relation answered by name', async () => {
                const { output } = await L.lookup(target, { filters: [{ field: 'brand.country', op: 'eq', value: 'DE' }], fields: ['code', 'brand'], limit: 50 }, CAPS);
                assert.strictEqual(output.total, 20);
                assert.ok(output.results.every((r) => r.brand === 'VANTRO'));
                const refused = await L.lookup(target, { filters: [{ field: 'brand.secret', op: 'eq', value: 1 }] }, CAPS);
                assert.match(refused.output.error, /not a column you may filter on.*brand\.<column>/);
            });

            await t.test('details columns filter the parent rows and come back with them', async () => {
                const { output } = await L.lookup(target, { filters: [{ field: 'size.frame_cm', op: 'eq', value: 54 }], fields: ['code', 'size.frame_cm'], limit: 50 }, CAPS);
                // i < 40 with i % 4 == 3.
                assert.strictEqual(output.total, 10);
                assert.ok(output.results.every((r) => r['size.frame_cm'] === 54));
                const count = await L.lookup(target, { filters: [{ field: 'size.frame_cm', op: 'gte', value: 52 }], aggregate: { op: 'count' } }, CAPS);
                assert.strictEqual(Number(count.output.aggregate.value), 20);
            });

            await t.test('an empty derived value is answered as not found; the raw text stays searchable', async () => {
                const { output } = await L.lookup(target, { search: 'single', fields: ['code', 'gears'], limit: 50 }, CAPS);
                assert.strictEqual(output.total, 12);
                assert.ok(output.results.every((r) => r.gears === L.NOT_FOUND));
                assert.ok(output.searched_fields.includes('description'));
            });
        } finally {
            await engine.close();
        }
    });
}
