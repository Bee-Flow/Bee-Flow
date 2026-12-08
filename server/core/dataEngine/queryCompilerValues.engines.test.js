/**
 * compileValueSearch (the values a column holds that look like some words) and a
 * filter through a details table read backwards (`via`), on both engines, plus
 * the fuzzy match of Postgres with pg_trgm (PGlite with the extension loaded).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/queryCompilerValues.engines.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qc = require('./queryCompiler');
const { ddlForTable } = require('./dataModel/ddl');
const { APP_ENGINES } = require('../../testUtils/appEngines');
const { toDollarParams, _normalizeRows } = require('../../stores/lib/pgAppEngine');

const BIKES = {
    id: 'tbl_bikes1',
    key: 'bikes',
    fields: [
        { id: 'fld_code', key: 'code', type: 'text' },
        { id: 'fld_brand', key: 'brand', type: 'text' },
        { id: 'fld_color', key: 'color', type: 'select', options: ['red', 'blue', 'stainless'] },
        { id: 'fld_price', key: 'price', type: 'number' },
    ],
};
const SPECS = {
    id: 'tbl_specs1',
    key: 'bike_specs',
    fields: [
        { id: 'fld_bike', key: 'bike', type: 'relation', unique: true, relation: { table: 'tbl_bikes1', onDelete: 'cascade' } },
        { id: 'fld_frame', key: 'frame_cm', type: 'number' },
    ],
};
const ALL = { where: '1=1', params: [] };
const BRANDS = ['TORVEL', 'VANTRO', 'MERLOK', 'Torvel'];

async function seed(engine) {
    const dialect = engine.dialect;
    await engine.exec(ddlForTable(BIKES, { dialect }));
    await engine.exec(ddlForTable(SPECS, { dialect }));
    for (let i = 0; i < 40; i++) {
        const ins = qc.compileInsert(BIKES, { code: `B-${i}`, brand: BRANDS[i % 4], color: ['red', 'blue', 'stainless'][i % 3], price: 100 + i },
            { createdBy: 'u1', orgId: 'o1', dialect, id: `b${i}` });
        await engine.query(ins.sql, ins.params);
        if (i % 2 === 0) {
            const spec = qc.compileInsert(SPECS, { bike: `b${i}`, frame_cm: 50 + (i % 6) }, { createdBy: 'u1', orgId: 'o1', dialect, id: `s${i}` });
            await engine.query(spec.sql, spec.params);
        }
    }
}

const DETAILS = { details: { tableMeta: SPECS, accessFilter: ALL, via: 'bike' } };

for (const [name, make] of APP_ENGINES) {
    test(`${name}: value search and a filter through a details table`, async (t) => {
        const engine = make();
        try {
            await seed(engine);
            const dialect = engine.dialect;

            await t.test('the values that hold a term, any case, with their row counts', async () => {
                const c = qc.compileValueSearch(BIKES, { field: 'brand', terms: ['torv'], dialect }, ALL);
                const { rows } = await engine.query(c.sql, c.params);
                const got = Object.fromEntries(rows.map((r) => [r.value, Number(r.n)]));
                assert.deepStrictEqual(got, { TORVEL: 10, Torvel: 10 });
            });

            await t.test('several terms are ORed; a select field is searched too', async () => {
                const c = qc.compileValueSearch(BIKES, { field: 'color', terms: ['stain', 'blu'], dialect }, ALL);
                const { rows } = await engine.query(c.sql, c.params);
                assert.deepStrictEqual(rows.map((r) => r.value).sort(), ['blue', 'stainless']);
            });

            await t.test('the access filter and the filters narrow the rows counted', async () => {
                const c = qc.compileValueSearch(BIKES, { field: 'brand', terms: ['TORVEL'], filters: [{ field: 'price', op: 'lt', value: 110 }], dialect },
                    { where: '"code" <> ?', params: ['B-0'] });
                const { rows } = await engine.query(c.sql, c.params);
                const total = rows.reduce((s, r) => s + Number(r.n), 0);
                // i < 10 with brand TORVEL/Torvel: i = 0, 3, 4, 7, 8; B-0 is hidden.
                assert.strictEqual(total, 4);
            });

            await t.test('a number field is refused by name', () => {
                assert.throws(() => qc.compileValueSearch(BIKES, { field: 'price', terms: ['1'], dialect }, ALL), /"price" is not a text or select field/);
            });

            await t.test('details.<field> filters the parent rows through the details table', async () => {
                const c = qc.compileRecordList(BIKES, { filters: [{ field: 'details.frame_cm', op: 'gte', value: 54 }], limit: 50, dialect }, ALL, { related: DETAILS });
                const { rows } = await engine.query(c.sql, c.params);
                // Even i with i % 6 in {4, 5}: i = 4, 10, 16, 22, 28, 34.
                assert.deepStrictEqual(rows.slice(0, c.limit).map((r) => r.code).sort(), ['B-10', 'B-16', 'B-22', 'B-28', 'B-34', 'B-4']);
                const n = qc.compileRecordCount(BIKES, { filters: [{ field: 'details.frame_cm', op: 'gte', value: 54 }], dialect }, ALL, { related: DETAILS });
                assert.strictEqual(Number((await engine.query(n.sql, n.params)).rows[0].total), 6);
            });

            await t.test('the details table\'s own access filter applies inside', async () => {
                const hidden = { details: { ...DETAILS.details, accessFilter: { where: '1=0', params: [] } } };
                const c = qc.compileRecordList(BIKES, { filters: [{ field: 'details.frame_cm', op: 'gte', value: 0 }], dialect }, ALL, { related: hidden });
                assert.strictEqual((await engine.query(c.sql, c.params)).rows.length, 0);
            });

            await t.test('a backwards table whose link does not point here is refused', () => {
                const wrong = { details: { tableMeta: { ...SPECS, fields: [{ ...SPECS.fields[0], relation: { table: 'tbl_other' } }, SPECS.fields[1]] }, accessFilter: ALL, via: 'bike' } };
                assert.throws(() => qc.compileRecordList(BIKES, { filters: [{ field: 'details.frame_cm', op: 'gt', value: 1 }], dialect }, ALL, { related: wrong }), /does not point back/);
            });
        } finally {
            await engine.close();
        }
    });
}

test('pg with pg_trgm: a value that only looks like the term is found, best match first', async () => {
    const { PGlite } = require('@electric-sql/pglite');
    const { pg_trgm } = require('@electric-sql/pglite/contrib/pg_trgm');
    const db = new PGlite({ extensions: { pg_trgm } });
    try {
        await db.exec('CREATE EXTENSION IF NOT EXISTS pg_trgm');
        const engine = {
            dialect: 'pg',
            exec: (sql) => db.exec(sql),
            query: async (sql, params) => ({ rows: _normalizeRows(await db.query(toDollarParams(sql, params.length), params)) }),
        };
        await seed(engine);
        const c = qc.compileValueSearch(BIKES, { field: 'brand', terms: ['TORVELL'], trigram: 'public', dialect: 'pg' }, ALL);
        const { rows } = await engine.query(c.sql, c.params);
        assert.deepStrictEqual(rows.map((r) => r.value).sort(), ['TORVEL', 'Torvel']);
        assert.ok(rows.every((r) => Number(r.score) >= 0.5));
        // A schema name that is not a plain identifier is never interpolated: no fuzzy part then.
        const odd = qc.compileValueSearch(BIKES, { field: 'brand', terms: ['x'], trigram: 'pub"lic', dialect: 'pg' }, ALL);
        assert.ok(!odd.sql.includes('word_similarity'));
    } finally {
        await db.close();
    }
});
