/**
 * The fixed failure reasons of migrationPreview.mts against what the databases
 * really say: a column a generated column still reads, a generated column that
 * reads another one, a column an index outside the model still uses, a function
 * the engine does not have. Real SQLite (better-sqlite3) and real Postgres
 * (PGlite, through the per-app engine).
 *
 * On Postgres a stored computed field is a plain column the table's row trigger
 * assigns: what the database refuses about its expression, it refuses on the
 * field's check or while the rows are recomputed, and the failure names the field.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/migrationFailure.engines.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Database = require('better-sqlite3');

process.env.NODE_ENV = 'test';

const { usePgAppEngine } = require('../../testUtils/pgAppEngine.testkit');
const dataModel = require('../../appStudio/dataModel');
const { migrationFailureReason, migrationFailureFor, FAILURE_REASONS } = require('./migrationPreview.mts');

const BRAND = { id: 'fld_brand1', key: 'brand', name: 'Brand', type: 'text' };
const EAN = { id: 'fld_ean001', key: 'ean', name: 'EAN', type: 'text' };
const NORM = { id: 'fld_norm01', key: 'brand_norm', name: 'Norm', type: 'computed', computed: { expr: 'upper(brand)', stored: true } };
const model = (fields) => ({ modelVersion: 1, tables: [{ id: 'tbl_prices1', key: 'price_list', name: 'Price list', fields }] });
const FULL = model([BRAND, EAN, NORM]);

function failureOf(run) {
    try { run(); } catch (e) { return e; }
    return assert.fail('the statement was expected to fail');
}

test('SQLite: the real messages map to the fixed reasons, and the failure names fields from the model only', () => {
    const db = new Database(':memory:');
    const apply = (statements) => dataModel.applyPlanTolerantly(db, statements, { log: { warn() {} } });
    apply(dataModel.migrationPlan({ tables: [] }, FULL, { dialect: 'sqlite' }));
    db.prepare(`INSERT INTO price_list (id, brand, ean) VALUES ('rec_1', 'private brand', '8712345')`).run();

    // A generated column the model does not know about still reads the column (drift).
    const reads = failureOf(() => db.exec('ALTER TABLE price_list DROP COLUMN brand'));
    assert.strictEqual(migrationFailureReason(reads), 'dependent_computed');

    // An index made outside the data model sits on a column the model drops.
    db.exec('CREATE INDEX bfkey_outside ON price_list (ean)');
    const planned = dataModel.planMigration(FULL, model([BRAND, NORM]), { dialect: 'sqlite' });
    const failed = failureOf(() => apply(planned.statements));
    const failure = migrationFailureFor(failed, planned);
    assert.deepStrictEqual([failure.kind, failure.reason, failure.field, failure.message], ['drop', 'indexed_column', 'ean', FAILURE_REASONS.indexed_column]);
    assert.ok(!JSON.stringify(failure).includes('bfkey_outside'), 'nothing of the database text');

    const unknown = failureOf(() => db.prepare('SELECT to_char(brand) FROM price_list').all());
    assert.strictEqual(migrationFailureReason(unknown), 'unknown_function');
    const random = failureOf(() => db.exec(`ALTER TABLE price_list ADD COLUMN y TEXT GENERATED ALWAYS AS (random()) VIRTUAL`));
    assert.strictEqual(migrationFailureReason(random), 'not_deterministic');
    db.close();
});

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-failure';
let appSeq = 0;

/** A fresh app with `m` applied; `apply` answers null or the error of the plan. */
async function openApp(m = FULL) {
    const appId = `fail${++appSeq}`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const apply = (statements) => pgApp.engine.applyMigration(OWNER, appId, statements).then(() => null, (e) => e);
    const exec = (sql, params = []) => pgApp.engine.exec(OWNER, appId, sql, params);
    const all = async (sql) => (await pgApp.engine.query(OWNER, appId, sql)).rows;
    assert.strictEqual(await apply(dataModel.migrationPlan({ tables: [] }, m, { dialect: 'pg' })), null);
    return { appId, apply, exec, all };
}

const computed = (key, expr, type) => ({ id: `fld_${key}01`, key, name: key, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) } });
const QTY = { id: 'fld_qty001', key: 'qty', name: 'Qty', type: 'number', subtype: 'integer' };

test('Postgres: what the database says about generated columns maps to the fixed reasons (a table that still has them)', async () => {
    const db = await openApp(model([BRAND, EAN]));
    assert.strictEqual(await db.apply(['ALTER TABLE "price_list" ADD COLUMN "brand_norm" TEXT GENERATED ALWAYS AS (upper("brand")) STORED']), null);
    const reads = await db.apply(['ALTER TABLE "price_list" DROP COLUMN "brand"']);
    assert.strictEqual(String(reads.sqlState ?? reads.code), '2BP01');
    assert.strictEqual(migrationFailureReason(reads), 'dependent_computed');
    const chain = await db.apply(['ALTER TABLE "price_list" ADD COLUMN "label" TEXT GENERATED ALWAYS AS ("brand_norm" || \'!\') STORED']);
    assert.strictEqual(migrationFailureReason(chain), 'generated_chain');
    const volatile = await db.apply(['ALTER TABLE "price_list" ADD COLUMN "r" TEXT GENERATED ALWAYS AS (random()::text) STORED']);
    assert.strictEqual(migrationFailureReason(volatile), 'not_deterministic');

    // The planner gets past all three: the plan that drops the column turns the generated column into a plain one first.
    assert.strictEqual(await db.apply(dataModel.planMigration(FULL, model([EAN]), { dialect: 'pg' }).statements), null);
});

test('Postgres: a function the database does not have is refused on the check of the field, and nothing is changed', async () => {
    const db = await openApp();
    await db.exec(`INSERT INTO price_list (id, brand, ean) VALUES ('rec_1', 'torvel', '8712345')`);
    const planned = dataModel.planMigration(FULL, model([BRAND, EAN, NORM, computed('day', "strftime('%Y', brand)")]), { dialect: 'pg' });
    const failed = await db.apply(planned.statements);
    const failure = migrationFailureFor(failed, planned);
    assert.deepStrictEqual(
        [failure.kind, failure.reason, failure.table, failure.field, failure.code, failure.message],
        ['recompute', 'unknown_function', 'price_list', 'day', '42883', FAILURE_REASONS.unknown_function],
    );
    assert.ok(!JSON.stringify(failure).includes('torvel'), 'nothing of a row');
    // The plan ran in one transaction: the table is as it was, its trigger included.
    await db.exec(`INSERT INTO price_list (id, brand, ean) VALUES ('rec_2', 'vantro', '8712346')`);
    assert.deepStrictEqual(await db.all(`SELECT * FROM price_list WHERE id = 'rec_2'`).then((r) => [r[0].brand_norm, 'day' in r[0]]), ['VANTRO', false]);
});

test('Postgres: types the database cannot combine, and a stored computed field of a new table', async () => {
    const db = await openApp();
    const mixed = dataModel.planMigration(FULL, model([BRAND, EAN, NORM, computed('twice', 'brand * 2', 'number')]), { dialect: 'pg' });
    const failure = migrationFailureFor(await db.apply(mixed.statements), mixed);
    assert.deepStrictEqual([failure.kind, failure.reason, failure.field], ['recompute', 'type_mismatch', 'twice']);

    // A new table: the field's check is an op of its own, reported as the field not computing.
    const parts = { id: 'tbl_parts01', key: 'parts', name: 'Parts', fields: [{ ...BRAND, id: 'fld_pname1', key: 'name' }, computed('year', "strftime('%Y', name)")] };
    const withParts = { ...FULL, tables: [...FULL.tables, parts] };
    const planned = dataModel.planMigration(FULL, withParts, { dialect: 'pg' });
    assert.deepStrictEqual(planned.ops.map((o) => [o.kind, o.fieldKey]), [['check', 'year']]);
    const refused = migrationFailureFor(await db.apply(planned.statements), planned);
    assert.deepStrictEqual([refused.kind, refused.reason, refused.table, refused.field], ['recompute', 'unknown_function', 'parts', 'year']);
    assert.deepStrictEqual(await db.all(`SELECT to_regclass('parts') AS t`), [{ t: null }], 'the table was not made');
});

test('Postgres: a row the expression fails on while the rows are recomputed names the field whose assignment failed', async () => {
    const db = await openApp(model([BRAND, QTY]));
    await db.exec(`INSERT INTO price_list (id, brand, qty) VALUES ('rec_1', 'merlok', 5), ('rec_2', 'private brand', 0)`);
    const next = model([BRAND, QTY, computed('half', 'qty / 2', 'number'), computed('ratio', '10 / qty', 'number'), computed('tag', "brand || '!'")]);
    const planned = dataModel.planMigration(model([BRAND, QTY]), next, { dialect: 'pg' });
    const failed = await db.apply(planned.statements);
    assert.strictEqual(failed.migrationStatementIndex, planned.triggers[0].backfillAt, 'the UPDATE that recomputes the rows');
    const failure = migrationFailureFor(failed, planned);
    assert.deepStrictEqual(
        [failure.kind, failure.reason, failure.field, failure.code, failure.message],
        ['recompute', 'division_by_zero', 'ratio', '22012', FAILURE_REASONS.division_by_zero],
    );
    assert.ok(!JSON.stringify(failure).includes('private brand'), 'nothing of a row');
    assert.deepStrictEqual(Object.keys((await db.all('SELECT * FROM price_list LIMIT 1'))[0]).filter((k) => ['half', 'ratio', 'tag'].includes(k)), [], 'nothing was added');

    // Guarded, the same change goes through.
    const guarded = model([BRAND, QTY, computed('half', 'qty / 2', 'number'), computed('ratio', '10 / NULLIF(qty, 0)', 'number'), computed('tag', "brand || '!'")]);
    assert.strictEqual(await db.apply(dataModel.planMigration(model([BRAND, QTY]), guarded, { dialect: 'pg' }).statements), null);
    assert.deepStrictEqual((await db.all('SELECT ratio FROM price_list ORDER BY id')).map((r) => (r.ratio === null ? null : Number(r.ratio))), [2, null]);
});
