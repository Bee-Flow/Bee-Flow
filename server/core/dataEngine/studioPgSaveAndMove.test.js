// @typecheck
/**
 * Save and move (studioPgSaveAndMove.mts): the owner of an app whose move to Postgres failed
 * saves a fixed data model, and that one save moves the app with the new model, in one
 * transaction, or changes nothing and says per field why.
 *
 * Real Postgres (PGlite) and a real SQLite source (better-sqlite3).
 *
 * Run: cd server && node --test core/dataEngine/studioPgSaveAndMove.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.STUDIO_APP_ENGINE = 'pg';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { saveAndMove, unmovableChanges } = require('./studioPgSaveAndMove.mts');
const { TABLE_STATS_DDL } = require('../../stores/studioAppData/tableStatsSchema.mts');

const OWNER = 'owner-S';
const SYS = `"id" TEXT PRIMARY KEY, "created_at" TEXT, "updated_at" TEXT, "created_by" TEXT, "org_id" TEXT`;
const STAMP = '2026-08-07T09:00:00.000Z';

/** @type {any} */
let pg = null;
let sqliteUsable = true;
const query = (/** @type {string} */ sql, /** @type {unknown[]} */ params = []) => pgliteQuery(pg)(sql, params);

const sha256File = (/** @type {string} */ file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function bikesFile() {
    const Database = require('better-sqlite3');
    const file = path.join(os.tmpdir(), `beeflow-savemove-${process.pid}-${Math.random().toString(16).slice(2)}.db`);
    const db = new Database(file);
    db.exec(`CREATE TABLE "bikes" (${SYS}, "brand" TEXT, "frame_size" INTEGER,
        "brand_lower" TEXT GENERATED ALWAYS AS (lower(brand)) STORED, "size_code" INTEGER GENERATED ALWAYS AS (frame_size * 2) STORED)`);
    const ins = db.prepare(`INSERT INTO "bikes" ("id","created_at","updated_at","created_by","org_id","brand","frame_size") VALUES (?,?,?,?,?,?,?)`);
    ins.run('b1', STAMP, STAMP, OWNER, 'org1', 'TORVEL', 54);
    ins.run('b2', STAMP, STAMP, OWNER, 'org1', 'MERLOK', 50);
    db.close();
    return file;
}

const LOWER = { id: 'fld_lower1', key: 'brand_lower', name: 'Brand (lower)', type: 'computed', computed: { type: 'text', stored: true, expr: 'lower(brand)' } };
const ODD = { id: 'fld_odd001', key: 'size_code', name: 'Size code', type: 'computed', computed: { type: 'integer', stored: true, expr: 'no_such_function_in_postgres(frame_size)' } };
const BASE = [{ id: 'fld_brand1', key: 'brand', type: 'text' }, { id: 'fld_size01', key: 'frame_size', type: 'number', subtype: 'integer' }];
/** @param {unknown[]} fields @returns {any} */
const modelWith = (fields) => ({ tables: [{ id: 'tbl_bikes01', key: 'bikes', fields: [...BASE, ...fields] }] });
const STORED = modelWith([LOWER, ODD]);

/** @type {Record<string, string>} */
const files = {};

/** The seams of the move over PGlite; the app's file is a fresh copy each time (the move removes what it is handed). */
function io(/** @type {string} */ appId) {
    return {
        getClient: async () => ({ query, release() {} }),
        streamBlob: async () => {
            if (!files[appId]) return null;
            const copy = `${files[appId]}.${Math.random().toString(16).slice(2)}`;
            fs.copyFileSync(files[appId], copy);
            return copy;
        },
        openSqlite: (/** @type {string} */ file) => new (require('better-sqlite3'))(file, { readonly: true, fileMustExist: true }),
        sleep: async () => {},
    };
}

async function addFailedApp(/** @type {string} */ appId) {
    files[appId] = bikesFile();
    await query(`INSERT INTO studio_apps (id, user_id, name, db_sha256, data_model_version, engine_migration_error, engine_migration_problems, engine_migration_model_version)
        VALUES ($1,$2,'Bikes',$3,5,'refused','[{"table":"bikes"}]'::jsonb,5)`, [appId, OWNER, sha256File(files[appId])]);
    await query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1,$2,$3::jsonb,5)`, [appId, OWNER, JSON.stringify(STORED)]);
}

test.before(async () => {
    try { require('better-sqlite3'); } catch { sqliteUsable = false; }
    const { newPglite } = require('../../testUtils/pgliteTemplate');
    pg = newPglite();
    await pg.exec(`
        CREATE TABLE studio_apps (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT, engine TEXT NOT NULL DEFAULT 'sqlite', project_id TEXT,
            db_sha256 TEXT DEFAULT '', db_size BIGINT DEFAULT 0, data_model_version INT DEFAULT 0,
            engine_migration_error TEXT, engine_migration_problems JSONB, engine_migration_model_version INT,
            engine_migrated_at TIMESTAMPTZ, updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE studio_app_data_meta (
            app_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL,
            model JSONB NOT NULL DEFAULT '{}'::jsonb, model_version INTEGER NOT NULL DEFAULT 0,
            data_versions JSONB NOT NULL DEFAULT '{}'::jsonb, row_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE studio_app_datasets (id TEXT PRIMARY KEY, app_id TEXT NOT NULL);
        CREATE TABLE studio_app_dataset_cache (id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL, result JSONB NOT NULL DEFAULT '{}'::jsonb);
    `);
    await pg.exec(TABLE_STATS_DDL);
});

test.after(async () => {
    if (pg) await pg.close();
    for (const file of Object.values(files)) fs.rmSync(file, { force: true });
});

test('the field kept as a plain field: one save moves the app with the new model and the values SQLite computed', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const APP = 'app-savemove-01';
    await addFailedApp(APP);
    const fixed = modelWith([LOWER, { id: 'fld_odd001', key: 'size_code', name: 'Size code', type: 'number', subtype: 'integer' }]);

    const out = /** @type {any} */ (await saveAndMove(io(APP), { appId: APP, ownerId: OWNER, model: fixed, expectedVersion: 5 }));
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.version, 6);

    const app = await query('SELECT engine, engine_migration_error, engine_migration_problems, engine_migration_model_version, data_model_version FROM studio_apps WHERE id = $1', [APP]);
    assert.deepEqual(app.rows[0], { engine: 'pg', engine_migration_error: null, engine_migration_problems: null, engine_migration_model_version: null, data_model_version: 6 });
    const meta = await query('SELECT model, model_version FROM studio_app_data_meta WHERE app_id = $1', [APP]);
    assert.deepEqual(meta.rows[0].model, fixed);
    assert.equal(meta.rows[0].model_version, 6);
    const rows = await query(`SELECT id, brand_lower, size_code FROM "app_${APP}"."bikes" ORDER BY id`);
    assert.deepEqual(rows.rows.map((r) => [r.id, r.brand_lower, Number(r.size_code)]), [['b1', 'torvel', 108], ['b2', 'merlok', 100]],
        'the value SQLite computed stays; the field that is still computed is computed by Postgres');
    const stamp = await query(`SELECT value FROM "app_${APP}"."_meta" WHERE key = 'schema_stamp'`);
    assert.equal(stamp.rows[0].value, '6');
});

test('a model Postgres still refuses changes nothing and says per field why', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const APP = 'app-savemove-02';
    await addFailedApp(APP);
    const renamedLabel = modelWith([{ ...LOWER, name: 'Lower brand' }, ODD]);
    const out = /** @type {any} */ (await saveAndMove(io(APP), { appId: APP, ownerId: OWNER, model: renamedLabel, expectedVersion: 5 }));
    assert.equal(out.ok, false);
    assert.deepEqual(out.problems && out.problems.map((p) => [p.table, p.field, p.reasonId]), [['bikes', 'size_code', 'unknown_function']]);
    const app = await query('SELECT engine, engine_migration_error, data_model_version FROM studio_apps WHERE id = $1', [APP]);
    assert.deepEqual(app.rows[0], { engine: 'sqlite', engine_migration_error: 'refused', data_model_version: 5 }, 'the app and its recorded failure are as they were');
    const meta = await query('SELECT model_version FROM studio_app_data_meta WHERE app_id = $1', [APP]);
    assert.equal(meta.rows[0].model_version, 5);
    const schema = await query('SELECT 1 FROM information_schema.schemata WHERE schema_name = $1', [`app_${APP}`]);
    assert.equal(schema.rows.length, 0);
});

test('a dry run does the whole move and leaves everything as it was', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const APP = 'app-savemove-06';
    await addFailedApp(APP);
    const fixed = modelWith([LOWER, { id: 'fld_odd001', key: 'size_code', type: 'number', subtype: 'integer' }]);
    const out = /** @type {any} */ (await saveAndMove(io(APP), { appId: APP, ownerId: OWNER, model: fixed, expectedVersion: 5, dryRun: true }));
    assert.equal(out.ok, true);
    const app = await query('SELECT engine, data_model_version FROM studio_apps WHERE id = $1', [APP]);
    assert.deepEqual(app.rows[0], { engine: 'sqlite', data_model_version: 5 });
    const schema = await query('SELECT 1 FROM information_schema.schemata WHERE schema_name = $1', [`app_${APP}`]);
    assert.equal(schema.rows.length, 0);
});

test('a model that changed since it was loaded is a conflict, before anything is moved', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const APP = 'app-savemove-03';
    await addFailedApp(APP);
    const out = /** @type {any} */ (await saveAndMove(io(APP), { appId: APP, ownerId: OWNER, model: STORED, expectedVersion: 4 }));
    assert.deepEqual({ ok: out.ok, conflict: out.conflict, currentVersion: out.currentVersion }, { ok: false, conflict: true, currentVersion: 5 });
    assert.deepEqual(out.model, STORED);
});

test('a change the move cannot carry is refused: the copy goes by key', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const APP = 'app-savemove-04';
    await addFailedApp(APP);
    /** @type {any} */
    const renamed = { tables: [{ id: 'tbl_bikes01', key: 'bikes', fields: [{ ...BASE[0], key: 'make' }, BASE[1], LOWER, ODD] }] };
    const out = /** @type {any} */ (await saveAndMove(io(APP), { appId: APP, ownerId: OWNER, model: renamed, expectedVersion: 5 }));
    assert.equal(out.ok, false);
    assert.deepEqual(out.unmovable, [{ kind: 'field_key', table: 'bikes', field: 'brand', from: 'brand', to: 'make' }]);
    const app = await query('SELECT engine FROM studio_apps WHERE id = $1', [APP]);
    assert.equal(app.rows[0].engine, 'sqlite');
});

test('an app that is on Postgres already is left to the ordinary save', async () => {
    const APP = 'app-savemove-05';
    await query(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1,$2,'pg')`, [APP, OWNER]);
    const out = /** @type {any} */ (await saveAndMove(io(APP), { appId: APP, ownerId: OWNER, model: STORED, expectedVersion: null }));
    assert.deepEqual(out, { ok: false, alreadyMoved: true });
});

test('what a move cannot carry: renamed table and field keys, and a type change of a column with values', () => {
    const before = { tables: [
        { id: 'tbl_a', key: 'shops', fields: [{ id: 'f1', key: 'city', type: 'text' }, { id: 'f2', key: 'stock', type: 'number' }, ODD, LOWER] },
        { id: 'tbl_b', key: 'brands', fields: [] },
    ] };
    const after = { tables: [
        {
            id: 'tbl_a', key: 'stores',
            fields: [
                { id: 'f1', key: 'town', type: 'text' }, { id: 'f2', key: 'stock', type: 'text' },
                // A stored computed field kept as its plain result type, and one computed from now on: both carry.
                { id: 'fld_odd001', key: 'size_code', type: 'number', subtype: 'integer' }, { ...LOWER, computed: { ...LOWER.computed, expr: 'upper(brand)' } },
                { id: 'f9', key: 'new_field', type: 'text' },
            ],
        },
    ] };
    assert.deepEqual(unmovableChanges(before, after), [
        { kind: 'table_key', table: 'shops', field: null, from: 'shops', to: 'stores' },
        { kind: 'field_key', table: 'shops', field: 'city', from: 'city', to: 'town' },
        { kind: 'field_type', table: 'shops', field: 'stock', from: 'number', to: 'text' },
    ]);
});

test('a new field or table that takes the key of a removed one is refused: the copy would hand it the removed one\'s values', () => {
    const before = { tables: [{ id: 'tbl_a', key: 'shops', fields: [{ id: 'f1', key: 'status', type: 'text' }] }, { id: 'tbl_b', key: 'orders', fields: [] }] };
    const after = { tables: [{ id: 'tbl_a', key: 'shops', fields: [{ id: 'f2', key: 'status', type: 'number' }] }, { id: 'tbl_c', key: 'orders', fields: [] }] };
    assert.deepEqual(unmovableChanges(before, after), [
        { kind: 'field_key_reused', table: 'shops', field: 'status', from: 'text', to: 'number' },
        { kind: 'table_key_reused', table: 'orders', field: null, from: 'tbl_b', to: 'tbl_c' },
    ]);
});

test('a decimal field cannot become a whole-number field during a move', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const appId = 'app-savemove-whole';
    await addFailedApp(appId);
    const decimal = { ...BASE[1], subtype: undefined };
    const before = { tables: [{ ...STORED.tables[0], fields: [BASE[0], decimal] }] };
    const model = { tables: [{ ...before.tables[0], fields: BASE }] };
    await query('UPDATE studio_app_data_meta SET model = $2::jsonb WHERE app_id = $1', [appId, JSON.stringify(before)]);
    const out = await saveAndMove(io(appId), { appId, ownerId: OWNER, model, expectedVersion: 5 });
    assert.deepEqual(out, { ok: false, unmovable: [{ kind: 'field_type', table: 'bikes', field: 'frame_size', from: 'number', to: 'whole number' }] });
    assert.deepEqual(unmovableChanges(model, before), [], 'whole numbers can move into a decimal field');
    assert.equal((await query('SELECT engine FROM studio_apps WHERE id = $1', [appId])).rows[0].engine, 'sqlite');
});

test('a relation that turns from single to many, or back, is refused: its links live in a column on one side and in a junction on the other', () => {
    const single = { id: 'fld_brand2', key: 'brand_ref', type: 'relation', relation: { tableId: 'tbl_brands', many: false } };
    const many = { ...single, relation: { ...single.relation, many: true } };
    const before = { tables: [{ id: 'tbl_a', key: 'orders', fields: [single] }] };
    const after = { tables: [{ id: 'tbl_a', key: 'orders', fields: [many] }] };
    assert.deepEqual(unmovableChanges(before, after), [
        { kind: 'field_type', table: 'orders', field: 'brand_ref', from: 'single relation', to: 'many relation' },
    ]);
    assert.deepEqual(unmovableChanges(after, before), [
        { kind: 'field_type', table: 'orders', field: 'brand_ref', from: 'many relation', to: 'single relation' },
    ]);
    // A plain field that becomes a many relation would arrive without values as well.
    const text = { id: 'fld_brand2', key: 'brand_ref', type: 'text' };
    assert.deepEqual(unmovableChanges({ tables: [{ id: 'tbl_a', key: 'orders', fields: [text] }] }, after).map((c) => [c.kind, c.from, c.to]),
        [['field_type', 'text', 'many relation']]);
    // A many relation that stays many carries (its junction is copied).
    assert.deepEqual(unmovableChanges(after, after), []);
});

test('a stored computed field carries only as the plain field of its result type', () => {
    const label = { id: 'fld_label1', key: 'label', type: 'computed', computed: { type: 'text', stored: true, expr: "brand || '-' || code" } };
    const sized = { id: 'fld_size02', key: 'size2', type: 'computed', computed: { type: 'integer', stored: true, expr: 'frame_size * 2' } };
    const ratio = { id: 'fld_ratio1', key: 'ratio', type: 'computed', computed: { type: 'number', stored: true, expr: 'frame_size / 3.0' } };
    const before = { tables: [{ id: 'tbl_a', key: 'bikes', fields: [label, sized, ratio] }] };
    const asPlain = (/** @type {any} */ f, /** @type {any} */ rest) => ({ id: f.id, key: f.key, ...rest });
    const fits = { tables: [{ id: 'tbl_a', key: 'bikes', fields: [
        asPlain(label, { type: 'text' }), asPlain(sized, { type: 'number', subtype: 'integer' }), asPlain(ratio, { type: 'number' }),
    ] }] };
    assert.deepEqual(unmovableChanges(before, fits), []);
    // A whole number result also fits a decimal number field.
    assert.deepEqual(unmovableChanges(before, { tables: [{ id: 'tbl_a', key: 'bikes', fields: [asPlain(sized, { type: 'number' })] }] }), []);
    const misfits = { tables: [{ id: 'tbl_a', key: 'bikes', fields: [
        asPlain(label, { type: 'number' }), asPlain(sized, { type: 'date' }), asPlain(ratio, { type: 'number', subtype: 'integer' }),
    ] }] };
    assert.deepEqual(unmovableChanges(before, misfits), [
        { kind: 'field_type', table: 'bikes', field: 'label', from: 'computed text', to: 'number' },
        { kind: 'field_type', table: 'bikes', field: 'size2', from: 'computed integer', to: 'date' },
        { kind: 'field_type', table: 'bikes', field: 'ratio', from: 'computed number', to: 'whole number' },
    ]);
});
