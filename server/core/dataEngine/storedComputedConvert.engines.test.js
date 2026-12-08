/**
 * A Postgres schema whose stored computed fields are still generated columns, brought to plain
 * columns that the table's row trigger assigns (./storedComputedConvert.mts), and a data model
 * change planned against a table that has not been converted yet. Real Postgres through PGlite
 * and the per-app engine.
 *
 * The generated columns are made here by hand, in the form a table had before the trigger: a
 * field that reads another computed field carries that field's expression written out.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/storedComputedConvert.engines.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { usePgAppEngine } = require('../../testUtils/pgAppEngine.testkit');
const { plain, stored } = require('../../testUtils/modelFields.testkit');
const { planMigration } = require('./dataModel/migrationPlan');
const { validateDataModel } = require('../../appStudio/dataModel/modelValidate');
const { compileInsert, compileUpdate } = require('./queryCompilerWrite');
const { convertSchemaToTriggers, computedModeOf } = require('./storedComputedConvert.mts');

const ALL = { where: '1=1', params: [] };
const PG = { dialect: 'pg' };

const BASE = [
    plain('sku', 'text', { unique: true }), plain('brand', 'text'),
    plain('price', 'number'), plain('qty', 'number', { subtype: 'integer' }),
];
const COMPUTED = [
    stored('brand_norm', 'upper(trim(brand))'),
    stored('label', "brand_norm || ' ' || sku"),
    stored('total', 'price * qty', 'number'),
    stored('total_incl', 'round(total * 1.21, 2)', 'number'),
];
/** The same four fields as generated columns: `label` and `total_incl` carry what they read written out. */
const GENERATED = [
    `"brand_norm" TEXT GENERATED ALWAYS AS (upper(btrim("brand"))) STORED`,
    `"label" TEXT GENERATED ALWAYS AS (upper(btrim("brand")) || ' ' || "sku") STORED`,
    `"total" NUMERIC GENERATED ALWAYS AS ("price" * "qty") STORED`,
    `"total_incl" NUMERIC GENERATED ALWAYS AS (round(("price" * "qty") * 1.21, 2)) STORED`,
];
const table = (id, key, fields) => ({ id, key, name: key, fields });
const CATALOGUE = 'tbl_bikes01';
const model = (fields, more = []) => ({ modelVersion: 1, tables: [table(CATALOGUE, 'catalogue', fields), ...more] });
const MODEL = model([...BASE, ...COMPUTED]);

const ROWS = [
    { sku: 'B100', brand: ' Torvel', price: 10, qty: 3 },
    { sku: 'B101', brand: 'vantro ', price: 2.5, qty: 4 },
    { sku: 'B102', brand: 'Merlok', price: 100, qty: 1 },
];

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-convert';
let appSeq = 0;

/**
 * A fresh app whose tables exist with their plain fields only (`plainModel`), the given
 * generated columns added by hand, and ROWS in the catalogue.
 * @param {{ plainModel?: object, generated?: Record<string, string[]> }} [o]
 */
async function openGenerated({ plainModel = model(BASE), generated = { catalogue: GENERATED } } = {}) {
    const appId = `gen${++appSeq}`;
    const schema = `"app_${appId}"`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const apply = (planned) => pgApp.engine.applyMigration(OWNER, appId, planned.statements, { probes: planned.probes });
    const exec = (c) => pgApp.engine.exec(OWNER, appId, c.sql, c.params);
    const all = async (sql) => (await pgApp.engine.query(OWNER, appId, sql)).rows;
    await apply(planMigration({ tables: [] }, plainModel, PG));
    for (const [key, columns] of Object.entries(generated)) {
        for (const column of columns) await pgApp.rawQuery(`ALTER TABLE ${schema}."${key}" ADD COLUMN ${column}`);
    }
    const db = {
        appId, apply, exec, all,
        insert: (values, t = MODEL.tables[0]) => exec(compileInsert(t, values, PG)),
        row: async (sku) => (await all(`SELECT * FROM catalogue WHERE sku = '${sku}'`))[0],
        /** The generated columns the schema still has, as `table.column`. */
        generated: async () => (await all(
            `SELECT c.relname || '.' || a.attname AS col FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
              WHERE c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema())
                AND a.attgenerated = 's' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1`,
        )).map((r) => r.col),
        /** The conversion as its callers run it: in a transaction, with the search path on the schema. */
        convert: async (m) => {
            await pgApp.rawQuery('BEGIN');
            try {
                await pgApp.rawQuery(`SET LOCAL search_path = ${schema}, pg_temp`);
                const client = { query: pgApp.rawQuery };
                const outcome = await convertSchemaToTriggers(client, m);
                const mode = await computedModeOf(client);
                await pgApp.rawQuery('COMMIT');
                return { outcome, mode };
            } catch (e) {
                await pgApp.rawQuery('ROLLBACK');
                throw e;
            }
        },
    };
    for (const r of ROWS) await db.insert(r);
    return db;
}

const computedOf = (r) => [r.brand_norm, r.label, Number(r.total), Number(r.total_incl)];

test('(the starting point) the table computes through generated columns', async () => {
    const db = await openGenerated();
    assert.deepStrictEqual(await db.generated(), ['catalogue.brand_norm', 'catalogue.label', 'catalogue.total', 'catalogue.total_incl']);
    assert.deepStrictEqual(computedOf(await db.row('B100')), ['TORVEL', 'TORVEL B100', 30, 36.3]);
});

test('the conversion: plain columns with the values they had, a trigger for new writes, the schema marked', async () => {
    const db = await openGenerated();
    const before = await db.all('SELECT * FROM catalogue ORDER BY sku');
    const { outcome, mode } = await db.convert(MODEL);
    assert.deepStrictEqual(outcome, { tables: 1, columns: 4, failed: [] });
    assert.strictEqual(mode, 'trigger');
    assert.deepStrictEqual(await db.generated(), []);
    assert.deepStrictEqual(await db.all('SELECT * FROM catalogue ORDER BY sku'), before, 'no row changed');

    await db.insert({ sku: 'B200', brand: ' merlok ', price: 20, qty: 2 });
    assert.deepStrictEqual(computedOf(await db.row('B200')), ['MERLOK', 'MERLOK B200', 40, 48.4]);
    const id = (await db.row('B100')).id;
    await db.exec(compileUpdate(MODEL.tables[0], id, { brand: 'vantro', qty: 5 }, ALL, PG));
    assert.deepStrictEqual(computedOf(await db.row('B100')), ['VANTRO', 'VANTRO B100', 50, 60.5]);
});

test('a second conversion finds nothing to do', async () => {
    const db = await openGenerated();
    await db.convert(MODEL);
    const before = await db.all('SELECT * FROM catalogue ORDER BY sku');
    const { outcome, mode } = await db.convert(MODEL);
    assert.deepStrictEqual(outcome, { tables: 1, columns: 0, failed: [] });
    assert.strictEqual(mode, 'trigger');
    assert.deepStrictEqual(await db.all('SELECT * FROM catalogue ORDER BY sku'), before);
});

test('a stored computed field that had no column gets one, with a value in every row', async () => {
    // `code` joins a text to a number: no generated column could hold it, so the table never had one.
    const m = model([...BASE, ...COMPUTED, stored('code', "'X-' || qty")]);
    const db = await openGenerated();
    const { outcome } = await db.convert(m);
    assert.deepStrictEqual(outcome, { tables: 1, columns: 4, failed: [] });
    assert.deepStrictEqual((await db.all('SELECT code FROM catalogue ORDER BY sku')).map((r) => r.code), ['X-3', 'X-4', 'X-1']);
});

test('a table Postgres refuses is left as it was and named; the other tables convert; the schema is not marked', async () => {
    const PARTS = 'tbl_parts01';
    const partFields = [plain('name', 'text')];
    const db = await openGenerated({
        plainModel: model(BASE, [table(PARTS, 'parts', partFields)]),
        generated: { catalogue: GENERATED, parts: [`"name_norm" TEXT GENERATED ALWAYS AS (upper("name")) STORED`] },
    });
    const refused = model([...BASE, ...COMPUTED], [table(PARTS, 'parts', [...partFields, stored('name_norm', 'no_such_function(name)')])]);
    const first = await db.convert(refused);
    assert.deepStrictEqual(first.outcome, { tables: 1, columns: 4, failed: [{ tableId: PARTS, table: 'parts', code: '42883' }] });
    assert.strictEqual(first.mode, null);
    assert.deepStrictEqual(await db.generated(), ['parts.name_norm'], 'the refused table still computes the way it did');
    await db.exec({ sql: `INSERT INTO parts (id, name) VALUES ('p1', 'saddle')`, params: [] });
    assert.strictEqual((await db.all('SELECT name_norm FROM parts'))[0].name_norm, 'SADDLE');

    // With an expression Postgres takes, the next try finishes the schema.
    const fixed = model([...BASE, ...COMPUTED], [table(PARTS, 'parts', [...partFields, stored('name_norm', 'upper(name)')])]);
    const second = await db.convert(fixed);
    assert.deepStrictEqual(second.outcome, { tables: 2, columns: 1, failed: [] });
    assert.strictEqual(second.mode, 'trigger');
    assert.deepStrictEqual(await db.generated(), []);
});

test('a generated column the model no longer computes becomes a plain column with its values', async () => {
    const asPlain = model([...BASE, plain('brand_norm', 'text'), plain('label', 'text'), plain('total', 'number'), plain('total_incl', 'number')]);
    const db = await openGenerated();
    const { outcome } = await db.convert(asPlain);
    assert.deepStrictEqual(outcome, { tables: 0, columns: 4, failed: [] });
    assert.deepStrictEqual(await db.generated(), []);
    assert.strictEqual((await db.row('B101')).label, 'VANTRO B101');
    await db.insert({ sku: 'B300', brand: 'torvel', price: 1, qty: 1, label: 'by hand' }, asPlain.tables[0]);
    assert.strictEqual((await db.row('B300')).label, 'by hand');
});

/** Validate `next`, plan it from `current` and apply it to a table that still has generated columns. */
async function migrate(db, current, next, opts = {}) {
    assert.deepStrictEqual(validateDataModel(next).errors, []);
    const planned = planMigration(current, next, { ...PG, ...opts });
    await db.apply(planned);
    return planned;
}

test('a changed expression planned against generated columns: the table is converted by the plan itself', async () => {
    const db = await openGenerated();
    const next = model([...BASE, ...COMPUTED.map((f) => (f.key === 'brand_norm' ? stored('brand_norm', 'lower(trim(brand))') : f))]);
    await migrate(db, MODEL, next);
    assert.deepStrictEqual(await db.generated(), []);
    assert.deepStrictEqual(computedOf(await db.row('B100')), ['torvel', 'torvel B100', 30, 36.3]);
    await db.insert({ sku: 'B400', brand: 'VANTRO', price: 1, qty: 2 }, next.tables[0]);
    assert.deepStrictEqual(computedOf(await db.row('B400')), ['vantro', 'vantro B400', 2, 2.42]);
});

test('converting, renaming and dropping columns that generated columns read: each plan goes through', async () => {
    // Postgres refuses to change the type of a column a generated column reads, and to drop one.
    const db = await openGenerated();
    const retyped = model([...BASE.map((f) => (f.key === 'qty' ? plain('qty', 'number') : f)), ...COMPUTED]);
    await migrate(db, MODEL, retyped, { convertTypes: true });
    assert.deepStrictEqual(await db.generated(), []);
    assert.deepStrictEqual(computedOf(await db.row('B101')), ['VANTRO', 'VANTRO B101', 10, 12.1]);

    const db2 = await openGenerated();
    const renamed = model([
        ...BASE.map((f) => (f.key === 'brand' ? { ...f, key: 'maker' } : f)),
        ...COMPUTED.map((f) => (f.key === 'brand_norm' ? stored('brand_norm', 'upper(trim(maker))') : f)),
    ]);
    await migrate(db2, MODEL, renamed);
    assert.deepStrictEqual(await db2.generated(), []);
    await db2.insert({ sku: 'B500', maker: 'merlok', price: 1, qty: 1 }, renamed.tables[0]);
    assert.strictEqual((await db2.row('B500')).label, 'MERLOK B500');
    assert.strictEqual((await db2.row('B100')).label, 'TORVEL B100');

    const db3 = await openGenerated();
    const dropped = model(BASE.filter((f) => f.key !== 'price'));
    await migrate(db3, MODEL, dropped);
    assert.deepStrictEqual(await db3.generated(), []);
    const row = await db3.row('B100');
    assert.ok(!('price' in row) && !('total' in row) && !('label' in row));
});

test('a plan for another table leaves the generated columns of this one alone, and they keep computing', async () => {
    const db = await openGenerated();
    const next = model([...BASE, ...COMPUTED], [table('tbl_parts01', 'parts', [plain('name', 'text'), stored('name_norm', 'upper(name)')])]);
    await migrate(db, MODEL, next);
    assert.strictEqual((await db.generated()).length, 4);
    await db.insert({ sku: 'B600', brand: 'torvel', price: 3, qty: 3 });
    assert.deepStrictEqual(computedOf(await db.row('B600')), ['TORVEL', 'TORVEL B600', 9, 10.89]);
    await db.exec({ sql: `INSERT INTO parts (id, name) VALUES ('p1', 'saddle')`, params: [] });
    assert.strictEqual((await db.all('SELECT name_norm FROM parts'))[0].name_norm, 'SADDLE');
});

test('a plan that makes a table the schema already has (a model that lost track of it) turns its generated columns into plain ones before the checks', async () => {
    const db = await openGenerated();
    const before = await db.all('SELECT * FROM catalogue ORDER BY sku');
    await db.apply(planMigration({ tables: [] }, MODEL, PG));
    assert.deepStrictEqual(await db.generated(), []);
    assert.deepStrictEqual(await db.all('SELECT * FROM catalogue ORDER BY sku'), before, 'no row changed');
    await db.insert({ sku: 'B300', brand: 'torvel', price: 5, qty: 2 });
    assert.deepStrictEqual(computedOf(await db.row('B300')), ['TORVEL', 'TORVEL B300', 10, 12.1]);
});
