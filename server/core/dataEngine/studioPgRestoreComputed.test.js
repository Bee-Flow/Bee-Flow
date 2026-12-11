/**
 * Restoring the stored computed fields a move turned into plain fields, from the app's SQLite
 * backup: the scan of the backup (studioPgRestoreScan.mts) and the restore through the ordinary
 * data model save on Postgres (studioPgRestoreComputed.mts), on PGlite with the real per-app
 * engine and a real SQLite file.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/studioPgRestoreComputed.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { TABLE_STATS_DDL } = require('../../stores/studioAppData/tableStatsSchema.mts');
const { TABLE_JOBS_DDL } = require('../../stores/studioAppData/tableJobsSchema.mts');
const { CONNECTOR_SYNC_DDL } = require('../../stores/studioAppData/connectorSyncSchema.mts');
const { createPgAppEngine } = require('../../stores/lib/pgAppEngine');
const { makeDataModelSaver } = require('../../stores/studioAppDataStore');
const dataModel = require('../../appStudio/dataModel');
const engineFlag = require('../../utils/engineFlag');
const { generatedExpr, computedTypeOf, findRestorable } = require('./studioPgRestoreScan.mts');
const { restoreAppComputedFields } = require('./studioPgRestoreComputed.mts');

let Database = null;
try { Database = require('better-sqlite3'); } catch { /* skipped below */ }

const pg = newPglite();
const query = pgliteQuery(pg);
const client = { query, release() {} };
const engine = createPgAppEngine({
    runQuery: query, getClient: async () => client,
    logPrefix: 'StudioAppDB', entityLabel: 'Studio App DB', schemaFor: (appId) => `app_${appId}`,
});

const OWNER = 'owner-bikes';
const APP = 'bikeshop1';
const field = (id, key, extra) => ({ id, key, name: key, required: false, unique: false, ...extra });
const NAME = field('fld_b00001', 'name', { type: 'text' });
const QTY = field('fld_b00002', 'qty', { type: 'number', subtype: 'integer' });
const PRICE = field('fld_b00003', 'price', { type: 'number' });
// As the move left them: the plain field of each result type.
const TOTAL = field('fld_b00004', 'total', { type: 'number', name: 'Total', description: 'qty times price' });
const DOUBLE = field('fld_b00005', 'double_qty', { type: 'number', subtype: 'integer' });
const LABEL = field('fld_b00006', 'label', { type: 'text' });
const CODE = field('fld_b00007', 'code', { type: 'text' });
// Changed by its owner since the move: a whole number where the backup has a text column.
const NOTE = field('fld_b00008', 'note', { type: 'number', subtype: 'integer' });
const DEMOTED = { modelVersion: 1, tables: [{ id: 'tbl_b00001', key: 'orders', name: 'Orders', fields: [NAME, QTY, PRICE, TOTAL, DOUBLE, LABEL, CODE, NOTE] }] };

let backupFile = null;
const tempFiles = [];

/** The backup as the SQLite engine left it: generated columns made with the table and added later. */
function buildBackup() {
    const file = path.join(os.tmpdir(), `beeflow-restore-${process.pid}.db`);
    fs.rmSync(file, { force: true });
    const db = new Database(file);
    db.exec(`
        CREATE TABLE "orders" ("id" TEXT PRIMARY KEY, "created_at" TEXT, "updated_at" TEXT, "created_by" TEXT, "org_id" TEXT,
            "name" TEXT, "qty" INTEGER, "price" REAL,
            "total" REAL GENERATED ALWAYS AS (qty * price) STORED,
            "double_qty" INTEGER GENERATED ALWAYS AS (qty * 2) STORED);
        ALTER TABLE "orders" ADD COLUMN "label" TEXT GENERATED ALWAYS AS (upper(name) || ' (' || 'x, y' || ')') VIRTUAL;
        ALTER TABLE "orders" ADD COLUMN "code" TEXT GENERATED ALWAYS AS (hex(name)) VIRTUAL;
        ALTER TABLE "orders" ADD COLUMN "note" TEXT GENERATED ALWAYS AS (lower(name)) VIRTUAL;
        ALTER TABLE "orders" ADD COLUMN "gone" TEXT GENERATED ALWAYS AS (name) VIRTUAL;
    `);
    db.close();
    return file;
}

/** The io of the restore over PGlite: every download is a copy of the backup (the restore removes it). */
function io(backup = () => backupFile) {
    return {
        getClient: async () => client,
        downloadBackup: async () => {
            const src = backup();
            if (!src) return null;
            const copy = path.join(os.tmpdir(), `beeflow-restore-copy-${process.pid}-${tempFiles.length}.db`);
            fs.copyFileSync(src, copy);
            tempFiles.push(copy);
            return { path: copy, sha256: '' };
        },
        openSqlite: (file) => new Database(file, { readonly: true, fileMustExist: true }),
        saverOn: (txClient, hooks) => makeDataModelSaver({
            getClient: async () => txClient,
            applyMigration: engine.applyMigration,
            isPg: () => true,
            recountRows: async () => {},
            bumpDataVersion: hooks.bumpDataVersion,
            managedParts: { assertManagedWrite: async () => ({ managed: false }) },
        }).saveDataModel,
    };
}

const inApp = async (sql) => {
    await query('BEGIN');
    try {
        await query(`SET LOCAL search_path = "app_${APP}", pg_temp`);
        return (await query(sql)).rows;
    } finally {
        await query('COMMIT');
    }
};
const storedModel = async () => (await query(`SELECT model, model_version,
    COALESCE((SELECT jsonb_object_agg(table_key, data_version) FROM studio_app_table_stats WHERE app_id = m.app_id), '{}'::jsonb) AS data_versions
    FROM studio_app_data_meta m WHERE app_id = $1`, [APP])).rows[0];

before(async () => {
    engineFlag._setForTests('pg');
    await pg.exec(`
        CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT, engine TEXT NOT NULL DEFAULT 'pg',
            project_id TEXT, data_model_version INTEGER DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW());
        CREATE TABLE studio_app_data_meta (app_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, model JSONB NOT NULL,
            model_version INTEGER NOT NULL DEFAULT 0, data_versions JSONB NOT NULL DEFAULT '{}'::jsonb, updated_at TIMESTAMPTZ DEFAULT NOW());
        INSERT INTO studio_apps (id, user_id, name) VALUES ('${APP}', '${OWNER}', 'Bike shop');
        INSERT INTO studio_apps (id, user_id, name, engine) VALUES ('notes1', '${OWNER}', 'Notes', 'sqlite');
    `);
    await pg.exec(TABLE_STATS_DDL);
    // What a save that restructures a table asks: whether a job or a sync is writing into it.
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
    await pg.exec(CONNECTOR_SYNC_DDL);
    await engine.applyMigration(OWNER, APP, dataModel.migrationPlan({ tables: [] }, DEMOTED, { dialect: 'pg' }));
    // The rows hold what the move copied; the plain columns no longer follow the row.
    await inApp(`INSERT INTO orders (id, name, qty, price, total, double_qty, label, code, note) VALUES ('o1', 'saddle', 3, 2.5, 7.5, 6, 'SADDLE', '736164646C65', 1)`);
    await query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1, $2, $3::jsonb, 3)`, [APP, OWNER, JSON.stringify(DEMOTED)]);
    if (Database) backupFile = buildBackup();
});
after(async () => {
    engineFlag._setForTests(null);
    for (const f of [backupFile, ...tempFiles]) if (f) fs.rmSync(f, { force: true });
    await pg.close();
});

test('the expression of a generated column is read from the CREATE TABLE text as written', () => {
    const sql = `CREATE TABLE "t" ("id" TEXT, "a,b" TEXT DEFAULT ('x, y'), "sum" REAL GENERATED ALWAYS AS (round(a * (b + 1), 2)) STORED, [odd col] TEXT as (lower('AS (')))`;
    assert.equal(generatedExpr(sql, 'sum'), 'round(a * (b + 1), 2)');
    assert.equal(generatedExpr(sql, 'odd col'), "lower('AS (')");
    assert.equal(generatedExpr(sql, 'a,b'), null, 'a default is not an expression of a generated column');
    assert.equal(generatedExpr(sql, 'missing'), null);
    assert.deepEqual(['INTEGER', 'BIGINT', 'REAL', 'NUMERIC', 'TEXT', ''].map(computedTypeOf), ['integer', 'integer', 'number', 'number', 'text', 'text']);
});

test('only the plain field the move left is restored; a changed, computed or missing field is not', () => {
    const columns = [
        { table: 'orders', column: 'double_qty', declaredType: 'INTEGER', expr: 'qty * 2' },
        { table: 'orders', column: 'note', declaredType: 'TEXT', expr: 'lower(name)' },
        { table: 'orders', column: 'gone', declaredType: 'TEXT', expr: 'name' },
        { table: 'archive', column: 'x', declaredType: 'TEXT', expr: 'name' },
    ];
    const model = { tables: [{ ...DEMOTED.tables[0], fields: [...DEMOTED.tables[0].fields, field('fld_b00009', 'x', { type: 'computed', computed: { expr: 'name', stored: true } })] }] };
    const { restorable, leftAlone } = findRestorable(model, [...columns, { table: 'orders', column: 'x', declaredType: 'TEXT', expr: 'name' }]);
    assert.deepEqual(restorable.map((r) => r.after), [
        { id: 'fld_b00005', key: 'double_qty', name: 'double_qty', required: false, unique: false, type: 'computed', computed: { type: 'integer', expr: 'qty * 2', stored: true } },
    ], 'the subtype the move added goes; id, key, name and the rest stay');
    assert.deepEqual(leftAlone.map((l) => `${l.table}.${l.field}`), ['orders.note', 'orders.gone', 'archive.x']);
});

test('a dry run names what it would restore and what Postgres refuses, and changes nothing', async (t) => {
    if (!Database) return t.skip('better-sqlite3 unavailable');
    const report = await restoreAppComputedFields(io(), { id: APP, user_id: OWNER, name: 'Bike shop' }, { dryRun: true });
    assert.equal(report.status, 'would-restore');
    assert.deepEqual(report.fields.map((f) => [`${f.table}.${f.field}`, f.computedType, f.status]), [
        ['orders.total', 'number', 'would-restore'],
        ['orders.double_qty', 'integer', 'would-restore'],
        ['orders.label', 'text', 'would-restore'],
        ['orders.code', 'text', 'refused'],
    ]);
    assert.match(report.fields[3].reason, /function/i);
    assert.deepEqual(report.leftAlone.map((l) => `${l.table}.${l.field}`), ['orders.note', 'orders.gone']);
    const meta = await storedModel();
    assert.deepEqual([meta.model, meta.model_version, meta.data_versions], [DEMOTED, 3, {}]);
    assert.deepEqual(await inApp('SELECT total, label FROM orders'), [{ total: '7.5', label: 'SADDLE' }]);
});

test('the restore saves the fields Postgres takes as stored computed fields, computes every row and leaves the refused one plain', async (t) => {
    if (!Database) return t.skip('better-sqlite3 unavailable');
    const report = await restoreAppComputedFields(io(), { id: APP, user_id: OWNER, name: 'Bike shop' });
    assert.deepEqual([report.status, report.version], ['restored', 4]);
    assert.deepEqual(report.fields.map((f) => f.status), ['restored', 'restored', 'restored', 'refused']);
    const meta = await storedModel();
    assert.equal(meta.model_version, 4);
    const byKey = Object.fromEntries(meta.model.tables[0].fields.map((f) => [f.key, f]));
    assert.deepEqual(byKey.total, { ...TOTAL, type: 'computed', computed: { type: 'number', expr: 'qty * price', stored: true } });
    assert.deepEqual(byKey.label.computed, { type: 'text', expr: "upper(name) || ' (' || 'x, y' || ')'", stored: true });
    assert.deepEqual([byKey.double_qty.subtype, byKey.code, byKey.note], [undefined, CODE, NOTE]);
    assert.deepEqual(meta.data_versions, { orders: 1 });
    await inApp(`UPDATE orders SET qty = 4`);
    await inApp(`INSERT INTO orders (id, name, qty, price) VALUES ('o2', 'pedal', 2, 10)`);
    const rows = await inApp('SELECT id, total, double_qty, label FROM orders ORDER BY id');
    assert.deepEqual(rows.map((r) => [r.id, Number(r.total), Number(r.double_qty), r.label]), [
        ['o1', 10, 8, 'SADDLE (x, y)'],
        ['o2', 20, 4, 'PEDAL (x, y)'],
    ]);

    const again = await restoreAppComputedFields(io(), { id: APP, user_id: OWNER });
    assert.deepEqual(again.fields.map((f) => [f.field, f.status]), [['code', 'refused']], 'a second run only finds the refused field again');
    assert.equal((await storedModel()).model_version, 4);
});

test('an app without a backup, and an app not on Postgres, are reported and left alone', async (t) => {
    if (!Database) return t.skip('better-sqlite3 unavailable');
    assert.equal((await restoreAppComputedFields(io(() => null), { id: APP, user_id: OWNER })).status, 'no-backup');
    assert.equal((await restoreAppComputedFields(io(), { id: 'notes1', user_id: OWNER })).status, 'not-on-pg');
});

test('demoted fields that use a bool as 0/1, IS NOT and a lenient CAST are restored and compute what SQLite computed', async (t) => {
    if (!Database) return t.skip('better-sqlite3 unavailable');
    const APP2 = 'idioms1';
    const plain = (id, key, type, extra) => field(id, key, { type, ...extra });
    const model = { modelVersion: 1, tables: [{ id: 'tbl_i00001', key: 'parts', name: 'Parts', fields: [
        plain('fld_i00001', 'kind', 'text'), plain('fld_i00002', 'done', 'bool'), plain('fld_i00003', 'code_text', 'text'),
        plain('fld_i00004', 'is_ready', 'number', { subtype: 'integer' }), plain('fld_i00005', 'done_plus', 'number', { subtype: 'integer' }),
        plain('fld_i00006', 'not_part', 'number', { subtype: 'integer' }), plain('fld_i00007', 'lead_num', 'number', { subtype: 'integer' }),
    ] }] };
    const rows = [
        ['r1', 'part', 1, '12abc'], ['r2', 'other', 0, 'X1'], ['r3', null, 1, ''], ['r4', 'part', null, ' 8'],
        ['r5', 'other', 1, '-3x'], ['r6', 'part', 0, null], ['r7', 'other', null, '45'], ['r8', 'kit', 0, '7'],
    ];
    const file = path.join(os.tmpdir(), `beeflow-restore-idioms-${process.pid}.db`);
    fs.rmSync(file, { force: true });
    const db = new Database(file);
    db.exec(`CREATE TABLE "parts" ("id" TEXT PRIMARY KEY, "created_at" TEXT, "updated_at" TEXT, "created_by" TEXT, "org_id" TEXT,
        "kind" TEXT, "done" INTEGER, "code_text" TEXT,
        "is_ready" INTEGER GENERATED ALWAYS AS (COALESCE(done, 0) = 1) STORED,
        "done_plus" INTEGER GENERATED ALWAYS AS (done + 1) STORED,
        "not_part" INTEGER GENERATED ALWAYS AS (kind IS NOT 'part') STORED,
        "lead_num" INTEGER GENERATED ALWAYS AS (CAST(SUBSTR(code_text, 1, 2) AS INTEGER)) STORED)`);
    const ins = db.prepare(`INSERT INTO "parts" (id, kind, done, code_text) VALUES (?,?,?,?)`);
    for (const r of rows) ins.run(...r);
    const expected = db.prepare('SELECT id, is_ready, done_plus, not_part, lead_num FROM parts ORDER BY id').all();
    db.close();
    tempFiles.push(file);

    await pg.exec(`INSERT INTO studio_apps (id, user_id, name) VALUES ('${APP2}', '${OWNER}', 'Idioms')`);
    await engine.applyMigration(OWNER, APP2, dataModel.migrationPlan({ tables: [] }, model, { dialect: 'pg' }));
    await query('BEGIN');
    await query(`SET LOCAL search_path = "app_${APP2}", pg_temp`);
    for (const [id, kind, done, code] of rows) {
        await query('INSERT INTO parts (id, kind, done, code_text) VALUES ($1,$2,$3,$4)', [id, kind, done === null ? null : done === 1, code]);
    }
    await query('COMMIT');
    await query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1, $2, $3::jsonb, 1)`, [APP2, OWNER, JSON.stringify(model)]);

    const report = await restoreAppComputedFields(io(() => file), { id: APP2, user_id: OWNER, name: 'Idioms' });
    assert.deepEqual(report.fields.map((f) => [f.field, f.status, f.reason]), [
        ['is_ready', 'restored', undefined], ['done_plus', 'restored', undefined], ['not_part', 'restored', undefined], ['lead_num', 'restored', undefined],
    ]);
    await query('BEGIN');
    await query(`SET LOCAL search_path = "app_${APP2}", pg_temp`);
    const got = (await query('SELECT id, is_ready, done_plus, not_part, lead_num FROM parts ORDER BY id')).rows;
    await query('COMMIT');
    const num = (v) => (v === null || v === undefined ? null : Number(v));
    assert.deepEqual(got.map((r) => ({ id: r.id, is_ready: num(r.is_ready), done_plus: num(r.done_plus), not_part: num(r.not_part), lead_num: num(r.lead_num) })), expected);
});
