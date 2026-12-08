/**
 * The fixed failure reasons of migrationPreview.mts against what the databases
 * really say: a column a generated column still reads, a generated column that
 * reads another one, a column an index outside the model still uses, a function
 * the engine does not have. Real SQLite (better-sqlite3) and real Postgres
 * (PGlite, through the per-app engine).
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

test('Postgres: 2BP01, 42P17 and 42883 map to the fixed reasons, with the fields the model names', async () => {
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ('fail1', $1, 'pg')`, [OWNER]);
    const apply = (statements) => pgApp.engine.applyMigration(OWNER, 'fail1', statements);
    await apply(dataModel.migrationPlan({ tables: [] }, FULL, { dialect: 'pg' }));

    const reads = await apply(['ALTER TABLE "price_list" DROP COLUMN "brand"']).then(() => null, (e) => e);
    assert.strictEqual(String(reads.sqlState ?? reads.code), '2BP01');
    assert.strictEqual(migrationFailureReason(reads), 'dependent_computed');
    // The same refusal on the statement of a planned drop: the readers come from the model.
    const planned = dataModel.planMigration(FULL, model([EAN]), { dialect: 'pg' });
    const brandDrop = planned.ops.find((o) => o.kind === 'drop' && o.fieldKey === 'brand');
    const failure = migrationFailureFor(Object.assign(reads, { migrationStatementIndex: brandDrop.first }), planned);
    assert.deepStrictEqual([failure.reason, failure.field, failure.dependents], ['dependent_computed', 'brand', ['brand_norm']]);

    const chain = await apply(['ALTER TABLE "price_list" ADD COLUMN "label" TEXT GENERATED ALWAYS AS ("brand_norm" || \'!\') STORED']).then(() => null, (e) => e);
    assert.strictEqual(migrationFailureReason(chain), 'generated_chain');
    const fn = await apply(['ALTER TABLE "price_list" ADD COLUMN "day" TEXT GENERATED ALWAYS AS (strftime(\'%Y\', "brand")) STORED']).then(() => null, (e) => e);
    assert.strictEqual(migrationFailureReason(fn), 'unknown_function');
    const volatile = await apply(['ALTER TABLE "price_list" ADD COLUMN "r" TEXT GENERATED ALWAYS AS (random()::text) STORED']).then(() => null, (e) => e);
    assert.strictEqual(migrationFailureReason(volatile), 'not_deterministic');

    // The planner itself never gets there: a chain is written out, the readers go first.
    await apply(dataModel.planMigration(FULL, model([EAN]), { dialect: 'pg' }).statements);
});
