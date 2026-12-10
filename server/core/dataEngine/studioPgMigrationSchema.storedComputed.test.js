/**
 * The stored computed fields of a moved app: the move plans its tables as a
 * data model save does, so on Postgres such a field is a plain column that the
 * table's row trigger assigns (dataModel/storedComputedTrigger.mts), fields
 * that read each other included. A field whose expression Postgres refuses, or
 * whose result its column does not take, fails the move before a row is copied,
 * and the error names that field (studioPgMoveProblems.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/studioPgMigrationSchema.storedComputed.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { createSchemaObjects } = require('./studioPgMigrationSchema.mts');

const stored = (id, key, expr, type) => ({ id, key, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) } });
const model = (...computed) => ({
    modelVersion: 1,
    tables: [{
        id: 'tbl_bikes01', key: 'catalogue',
        fields: [
            { id: 'fld_a00001', key: 'brand', type: 'text' },
            { id: 'fld_a00002', key: 'qty', type: 'number', subtype: 'integer' },
            ...computed,
        ],
    }],
});

let pg = null;
const client = { query: (sql, params) => pgliteQuery(pg)(sql, params) };

/** createSchemaObjects in a schema of its own, inside a transaction as the move runs it. */
async function move(schema, m) {
    await pg.exec(`CREATE SCHEMA ${schema}; SET search_path = ${schema}, pg_temp`);
    await client.query('BEGIN');
    try {
        await createSchemaObjects(client, m);
        await client.query('COMMIT');
        return { error: null };
    } catch (error) {
        await client.query('ROLLBACK');
        return { error };
    }
}

test.before(() => { pg = newPglite(); });
test.after(async () => { if (pg) await pg.close(); });

test('stored computed fields become plain columns that the trigger assigns, a field that reads another one included', async () => {
    const m = model(
        stored('fld_a00003', 'brand_norm', 'upper(trim(brand))'),
        stored('fld_a00004', 'label', "brand_norm || ' x' || qty"),
        stored('fld_a00005', 'twice', 'qty * 2', 'integer'),
    );
    const { error } = await move('moved_ok', m);
    assert.strictEqual(error, null);
    const { rows: cols } = await client.query(
        `SELECT attname, attgenerated FROM pg_attribute WHERE attrelid = 'catalogue'::regclass AND attname IN ('brand_norm', 'label', 'twice') ORDER BY attname`,
    );
    assert.deepStrictEqual(cols.map((c) => [c.attname, c.attgenerated]), [['brand_norm', ''], ['label', ''], ['twice', '']]);
    // The copy writes the plain columns; Postgres computes the rest, on an update as well.
    await client.query(`INSERT INTO "catalogue" (id, brand, qty) VALUES ('r1', ' torvel ', 3)`);
    await client.query(`UPDATE "catalogue" SET qty = 4 WHERE id = 'r1'`);
    const { rows } = await client.query(`SELECT brand_norm, label, twice FROM "catalogue"`);
    assert.deepStrictEqual([rows[0].brand_norm, rows[0].label, Number(rows[0].twice)], ['TORVEL', 'TORVEL x4', 8]);
});

test('a field Postgres refuses fails the move and is named: an unknown function, text into a number', async () => {
    const unknown = await move('moved_fn', model(stored('fld_a00003', 'year', "strftime('%Y', brand)")));
    assert.strictEqual(unknown.error && unknown.error.code, 'move_refused');
    assert.deepStrictEqual(unknown.error.problems.map((p) => p.field), ['year']);
    assert.strictEqual(unknown.error.cause && unknown.error.cause.code, '42883');
    const mixed = await move('moved_type', model(stored('fld_a00003', 'n', "brand || '-x'", 'number')));
    assert.strictEqual(mixed.error && mixed.error.code, 'move_refused');
    assert.deepStrictEqual(mixed.error.problems.map((p) => p.field), ['n']);
    assert.strictEqual(mixed.error.cause && mixed.error.cause.code, '42804');
    const { rows } = await client.query(`SELECT to_regclass('moved_fn.catalogue') AS a, to_regclass('moved_type.catalogue') AS b`);
    assert.deepStrictEqual(rows, [{ a: null, b: null }], 'nothing of either schema stays');
});
