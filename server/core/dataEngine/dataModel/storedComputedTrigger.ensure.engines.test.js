/**
 * The callers that lead a plan with the table's own script (ddlForTable): the datatable routes
 * and the provisioners run `[ensure, ...plan]`, and some run the script alone. On Postgres that
 * script carries the function and the trigger of the table's stored computed fields, so:
 *
 *   - a table made by the script alone computes its fields;
 *   - the script of the NEW model in front of a plan that changes the table does no harm: the
 *     plan takes the trigger off before it touches a column or a row, and makes it again;
 *   - a repair (the plan from a table without fields) recomputes the rows.
 *
 * Real Postgres through PGlite and the per-app engine.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/dataModel/storedComputedTrigger.ensure.engines.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { usePgAppEngine } = require('../../../testUtils/pgAppEngine.testkit');
const { migrationPlan } = require('./migrationPlan');
const { ddlForTable, dropColumnDdl } = require('./ddl');

const PG = { dialect: 'pg' };
const TABLE_ID = 'tbl_bikes01';
const plain = (key, type = 'text', extra = {}) => ({ id: `fld_${key.replace(/_/g, '')}0`, key, name: key, type, ...extra });
const stored = (key, expr, type) => ({
    id: `fld_${key.replace(/_/g, '')}0`, key, name: key, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) },
});
const model = (fields) => ({ modelVersion: 1, tables: [{ id: TABLE_ID, key: 'catalogue', name: 'Catalogue', fields }] });
const tableOf = (m) => m.tables[0];
const ensureOf = (m) => ddlForTable(tableOf(m), { tableKeyById: new Map([[TABLE_ID, 'catalogue']]), dialect: 'pg', rowScope: 'all' });

const BASE = [plain('sku'), plain('brand'), plain('qty', 'number', { subtype: 'integer' })];
const NORM = stored('brand_norm', 'upper(trim(brand))');
const START = model([...BASE, NORM]);

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-ensure';
let appSeq = 0;

/** A fresh app whose table was made by the script alone, with three rows. */
async function open(m = START) {
    const appId = `ens${++appSeq}`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const apply = (statements) => pgApp.engine.applyMigration(OWNER, appId, statements);
    const exec = (sql, params = []) => pgApp.engine.exec(OWNER, appId, sql, params);
    const all = async (sql) => (await pgApp.engine.query(OWNER, appId, sql)).rows;
    await apply([ensureOf(m)]);
    await exec(`INSERT INTO catalogue (id, sku, brand, qty) VALUES ('r1', 'B100', ' torvel', 3), ('r2', 'B101', 'Vantro ', 4), ('r3', 'B102', 'merlok', 1)`);
    return { apply, exec, all, save: (before, after) => apply([ensureOf(after), ...migrationPlan(before, after, { ...PG, onlyTableIds: [TABLE_ID] })]) };
}

const column = async (db, name) => (await db.all(`SELECT ${name} AS v FROM catalogue ORDER BY id`)).map((r) => r.v);

test('a table made by its script alone computes its stored fields, and the script can run again', async () => {
    const db = await open();
    assert.deepStrictEqual(await column(db, 'brand_norm'), ['TORVEL', 'VANTRO', 'MERLOK']);
    await db.apply([ensureOf(START)]);
    await db.exec(`UPDATE catalogue SET brand = 'torvel bikes' WHERE id = 'r1'`);
    assert.deepStrictEqual(await column(db, 'brand_norm'), ['TORVEL BIKES', 'VANTRO', 'MERLOK']);
});

test('the script of the new model in front of the plan: new columns, an autonumber that numbers the rows, a new stored field that reads them', async () => {
    const db = await open();
    const next = model([...BASE, NORM, plain('size'), plain('nr', 'autonumber'), stored('tag', "brand_norm || '-' || nr || coalesce('-' || size, '')")]);
    // The script names NEW."tag", NEW."nr" and NEW."size" before the table has those columns:
    // the plan takes the trigger off before the autonumber writes every row.
    await db.save(START, next);
    assert.deepStrictEqual(await column(db, 'tag'), ['TORVEL-1', 'VANTRO-2', 'MERLOK-3']);
    await db.exec(`INSERT INTO catalogue (id, sku, brand, qty, nr, size) VALUES ('r4', 'B103', 'vantro', 2, 4, '54')`);
    assert.deepStrictEqual((await column(db, 'tag'))[3], 'VANTRO-4-54');
});

test('a save that leaves the stored fields alone runs the script and the one statement of the plan', async () => {
    const db = await open();
    const next = model([...BASE, NORM, plain('note')]);
    assert.deepStrictEqual(migrationPlan(START, next, PG), ['ALTER TABLE "catalogue" ADD COLUMN IF NOT EXISTS "note" TEXT']);
    await db.save(START, next);
    await db.exec(`INSERT INTO catalogue (id, sku, brand, qty, note) VALUES ('r4', 'B103', 'vantro', 2, 'x')`);
    assert.deepStrictEqual((await column(db, 'brand_norm'))[3], 'VANTRO');
});

test('a changed rule, a renamed column and a removed stored field, each saved with the script in front', async () => {
    const db = await open();
    const lower = model([...BASE, stored('brand_norm', 'lower(trim(brand))')]);
    await db.save(START, lower);
    assert.deepStrictEqual(await column(db, 'brand_norm'), ['torvel', 'vantro', 'merlok']);

    const renamed = model([plain('sku'), { ...plain('brand'), key: 'maker' }, BASE[2], stored('brand_norm', 'lower(trim(maker))')]);
    await db.save(lower, renamed);
    await db.exec(`INSERT INTO catalogue (id, sku, maker, qty) VALUES ('r4', 'B103', 'TORVEL', 2)`);
    assert.deepStrictEqual(await column(db, 'brand_norm'), ['torvel', 'vantro', 'merlok', 'torvel']);

    const bare = model([plain('sku'), { ...plain('brand'), key: 'maker' }, BASE[2]]);
    await db.save(renamed, bare);
    await db.exec(`INSERT INTO catalogue (id, sku, maker, qty) VALUES ('r5', 'B104', 'merlok', 2)`);
    assert.ok(!('brand_norm' in (await db.all('SELECT * FROM catalogue LIMIT 1'))[0]));
});

test('a repair: the plan from the table without its fields puts back what is missing and recomputes the rows', async () => {
    const db = await open();
    // Drift: the column of the stored field is gone, and so is the trigger.
    await db.apply(['DROP TRIGGER "_sc_tbl_bikes01" ON "catalogue"', 'ALTER TABLE "catalogue" DROP COLUMN "brand_norm"']);
    const stripped = model([]);
    await db.apply([ensureOf(START), ...migrationPlan(stripped, START, { ...PG, onlyTableIds: [TABLE_ID] })]);
    assert.deepStrictEqual(await column(db, 'brand_norm'), ['TORVEL', 'VANTRO', 'MERLOK']);
    await db.exec(`INSERT INTO catalogue (id, sku, brand, qty) VALUES ('r4', 'B103', 'vantro', 2)`);
    assert.deepStrictEqual((await column(db, 'brand_norm'))[3], 'VANTRO');
});

test('a column dropped by hand in front of the plan and added again under a new id: its readers are recomputed', async () => {
    const db = await open(model([...BASE, stored('double', 'qty * 2', 'number')]));
    const before = model([...BASE, stored('double', 'qty * 2', 'number')]);
    // The retyped column leaves the model the plan starts from; its DROP goes first, by hand.
    const after = model([plain('sku'), plain('brand'), { id: 'fld_qtynew0', key: 'qty', name: 'qty', type: 'number' }, stored('double', 'qty * 2', 'number')]);
    const beforeMinus = model(tableOf(before).fields.filter((f) => f.id !== 'fld_qty0'));
    const plan = migrationPlan(beforeMinus, after, { ...PG, onlyTableIds: [TABLE_ID] });
    await db.apply([ensureOf(after), dropColumnDdl('catalogue', 'qty', 'pg'), ...plan]);
    assert.deepStrictEqual(await column(db, 'double'), [null, null, null], 'the values went with the column they were computed from');
    await db.exec(`UPDATE catalogue SET qty = 2.5 WHERE id = 'r1'`);
    assert.strictEqual(Number((await column(db, 'double'))[0]), 5);
});
