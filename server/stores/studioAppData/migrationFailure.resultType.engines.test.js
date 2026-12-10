/**
 * A stored computed field on Postgres whose expression gives another type than
 * the field's result type: the check of the field decides as an assignment to
 * its column does (what a generated column accepted), when the model is saved.
 * Text into a number column is refused there and names the field; it never
 * waits for the first row. Real Postgres (PGlite, through the per-app engine).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/migrationFailure.resultType.engines.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { usePgAppEngine } = require('../../testUtils/pgAppEngine.testkit');
const dataModel = require('../../appStudio/dataModel');
const { migrationFailureFor, FAILURE_REASONS } = require('./migrationPreview.mts');

const BRAND = { id: 'fld_brand1', key: 'brand', name: 'Brand', type: 'text' };
const QTY = { id: 'fld_qty001', key: 'qty', name: 'Qty', type: 'number', subtype: 'integer' };
const PRICE = { id: 'fld_price1', key: 'price', name: 'Price', type: 'number' };
let fieldSeq = 0;
/** A stored computed field; `id` keeps a field the same one across two models. */
const computed = (key, expr, type, id = `fld_c${(++fieldSeq).toString(16).padStart(5, '0')}`) => (
    { id, key, name: key, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) } });
const model = (fields) => ({ modelVersion: 1, tables: [{ id: 'tbl_items01', key: 'items', name: 'Items', fields }] });
const EMPTY = { tables: [] };
const BASE = model([BRAND, QTY, PRICE]);

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-result-type';
let appSeq = 0;

async function openApp(m) {
    const appId = `rtype${++appSeq}`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const apply = (statements) => pgApp.engine.applyMigration(OWNER, appId, statements).then(() => null, (e) => e);
    const exec = (sql, params = []) => pgApp.engine.exec(OWNER, appId, sql, params);
    const all = async (sql) => (await pgApp.engine.query(OWNER, appId, sql)).rows;
    if (m) assert.strictEqual(await apply(dataModel.migrationPlan(EMPTY, m, { dialect: 'pg' })), null);
    return { apply, exec, all };
}

const N = 'fld_a00001';
const TEXT_AS_NUMBER = computed('n', "brand || '-x'", 'number', N);
const TEXT_AS_INTEGER = computed('n', "brand || '-x'", 'integer', N);

test('a new table: text into a number or integer field is refused on the check of the field, and the table is not made', async () => {
    for (const field of [TEXT_AS_NUMBER, TEXT_AS_INTEGER]) {
        const db = await openApp(null);
        const next = model([BRAND, field]);
        assert.deepStrictEqual(dataModel.validateDataModel(next).errors, [], 'the validator does not know the type an expression gives');
        const planned = dataModel.planMigration(EMPTY, next, { dialect: 'pg' });
        const failed = await db.apply(planned.statements);
        assert.ok(failed, `${field.computed.type}: the save is refused`);
        const failure = migrationFailureFor(failed, planned);
        assert.deepStrictEqual(
            [failure.kind, failure.reason, failure.table, failure.field, failure.code, failure.message],
            ['recompute', 'type_mismatch', 'items', 'n', '42804', FAILURE_REASONS.type_mismatch],
        );
        assert.deepStrictEqual(await db.all(`SELECT to_regclass('items') AS t`), [{ t: null }], 'the table was not made');
    }
});

test('a table with rows: the field is refused on its check, before a row is recomputed, and the table still takes rows', async () => {
    const db = await openApp(BASE);
    await db.exec(`INSERT INTO items (id, brand, qty, price) VALUES ('r1', 'torvel', 2, 9.5)`);
    const next = model([BRAND, QTY, PRICE, TEXT_AS_NUMBER]);
    const planned = dataModel.planMigration(BASE, next, { dialect: 'pg' });
    const failed = await db.apply(planned.statements);
    const op = planned.ops.find((o) => o.fieldKey === 'n');
    assert.ok(failed.migrationStatementIndex >= op.first && failed.migrationStatementIndex <= op.last, 'the statement that failed belongs to the field');
    const failure = migrationFailureFor(failed, planned);
    assert.deepStrictEqual([failure.kind, failure.reason, failure.field, failure.code], ['recompute', 'type_mismatch', 'n', '42804']);
    assert.ok(!JSON.stringify(failure).includes('torvel'), 'nothing of a row');
    await db.exec(`INSERT INTO items (id, brand, qty, price) VALUES ('r2', 'vantro', 1, 3)`);
    assert.deepStrictEqual((await db.all('SELECT id FROM items ORDER BY id')).map((r) => r.id), ['r1', 'r2']);
});

test('a field whose result type changes to one its expression does not give is refused the same way', async () => {
    const asText = model([BRAND, QTY, PRICE, computed('n', "brand || '-x'", undefined, N)]);
    const db = await openApp(asText);
    await db.exec(`INSERT INTO items (id, brand, qty, price) VALUES ('r1', 'merlok', 2, 9.5)`);
    const planned = dataModel.planMigration(asText, model([BRAND, QTY, PRICE, TEXT_AS_NUMBER]), { dialect: 'pg' });
    const failure = migrationFailureFor(await db.apply(planned.statements), planned);
    assert.deepStrictEqual([failure.reason, failure.field], ['type_mismatch', 'n']);
    assert.deepStrictEqual(await db.all('SELECT n FROM items'), [{ n: 'merlok-x' }], 'the field is as it was');
});

test('what an assignment to the column takes is accepted: a number as text, a number as integer, an integer as number, a text literal', async () => {
    const fields = [
        BRAND, QTY, PRICE,
        computed('as_text', 'price * 2'),
        computed('as_integer', 'price * 2', 'integer'),
        computed('as_number', 'qty + 1', 'number'),
        computed('literal', "'12'", 'number'),
        computed('label', "'X-' || qty"),
    ];
    const db = await openApp(model(fields));
    await db.exec(`INSERT INTO items (id, brand, qty, price) VALUES ('r1', 'torvel', 2, 9.5)`);
    const [row] = await db.all('SELECT as_text, as_integer, as_number, literal, label FROM items');
    assert.deepStrictEqual(
        [row.as_text, Number(row.as_integer), Number(row.as_number), Number(row.literal), row.label],
        ['19.0', 19, 3, 12, 'X-2'],
    );
});
