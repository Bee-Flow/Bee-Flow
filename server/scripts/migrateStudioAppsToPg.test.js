// @typecheck
/**
 * The SQLite → Postgres migrator, exercised end to end against a REAL Postgres
 * (@electric-sql/pglite) and a REAL SQLite source database (better-sqlite3 on a
 * temp file).
 *
 * What must hold, because a migration that is merely "mostly right" is worse
 * than none:
 *   • every row arrives, typed — booleans become booleans, numbers numbers;
 *   • a stored computed column is translated and still computes in Postgres;
 *   • a stored computed expression Postgres refuses fails the move of that app
 *     and leaves nothing of it behind;
 *   • batching (>500 rows) copies everything exactly once;
 *   • a dry run leaves Postgres empty and the app still on sqlite;
 *   • an already-migrated app is skipped, not migrated twice;
 *   • lookup, rollup and many-relation fields, linked tables, declared indexes
 *     and foreign keys arrive as a new Postgres app would have them;
 *   • one bad value or one dangling relation never costs the app its move;
 *   • a file that is not the one the app row names is refused.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test scripts/migrateStudioAppsToPg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.STUDIO_APP_ENGINE = 'pg';

const test = require('node:test');
const assert = require('node:assert');
const { pgliteQuery } = require('../testUtils/pglitePool');
const { TABLE_STATS_DDL } = require('../stores/studioAppData/tableStatsSchema.mts');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const crypto = require('node:crypto');
const { _migrateOne, translateComputedExpr, coerceForPg, migrateStudioApp, runMigrationPass, parseArgs, MIGRATED_SHA } = require('./migrateStudioAppsToPg');
const { planMigration } = require('../core/dataEngine/dataModel/migrationPlan');
const { junctionName, tableIndexName } = require('../core/dataEngine/dataModel/linkedFields');

const OWNER = 'owner-A';
const APP = 'app-aaaa1111-bbbb-2222-cccc-333333333333';

let pg = null;
let sqliteUsable = true;
let sqlitePath = null;
let sqliteSha = '';

const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const tmpFile = (tag) => path.join(os.tmpdir(), `beeflow-migrate-${tag}-${process.pid}-${Math.random().toString(16).slice(2)}.db`);

// ── node-pg-shaped adapters over pglite (same seam the engine uses) ──
// node-postgres's `query(sql, params)` over this PGlite (testUtils/pglitePool.js).
const rawQuery = (sql, params) => pgliteQuery(pg)(sql, params);
const client = { query: (sql, params) => rawQuery(sql, params), release() {} };

/** The plain columns of the `lines` table, shared by the models below. */
const LINE_FIELDS = [
    { id: 'fld_pos111', key: 'pos', type: 'number', subtype: 'integer' },
    { id: 'fld_name11', key: 'name', type: 'text' },
    { id: 'fld_qty111', key: 'qty', type: 'number' },
    { id: 'fld_done11', key: 'done', type: 'bool' },
    { id: 'fld_when11', key: 'when_at', type: 'datetime' },
];

// ── The source app: two tables, mixed types, a stored computed column ──
const MODEL = {
    modelVersion: 4,
    tables: [
        {
            id: 'tbl_lines1', key: 'lines',
            fields: [
                ...LINE_FIELDS,
                {
                    id: 'fld_csv111', key: 'csv_line', type: 'computed',
                    // The template idiom: char() and the REAL-trimming rtrim pair.
                    computed: {
                        type: 'text', stored: true,
                        expr: "COALESCE(CAST(pos AS TEXT),'') || char(59) || COALESCE(name,'') || char(59) || COALESCE(rtrim(rtrim(CAST(qty AS TEXT),'0'),'.'),'')",
                    },
                },
            ],
        },
        {
            id: 'tbl_notes1', key: 'notes',
            fields: [{ id: 'fld_body11', key: 'body', type: 'text' }],
        },
    ],
};

const BIG_ROWS = 1200; // > the migrator's 500-row batch

function buildSqliteFixture() {
    const Database = require('better-sqlite3');
    const file = path.join(os.tmpdir(), `beeflow-migrate-src-${process.pid}.db`);
    try { fs.unlinkSync(file); } catch { /* fresh */ }
    const db = new Database(file);
    db.exec(`
        CREATE TABLE "_retention_attachment_outbox" (id TEXT PRIMARY KEY NOT NULL);
        INSERT INTO "_retention_attachment_outbox" VALUES ('pending-file');
        CREATE TABLE "lines" (
            "id" TEXT PRIMARY KEY, "created_at" TEXT, "updated_at" TEXT,
            "created_by" TEXT, "org_id" TEXT,
            "pos" INTEGER, "name" TEXT, "qty" REAL, "done" INTEGER, "when_at" TEXT,
            "csv_line" TEXT GENERATED ALWAYS AS (
                COALESCE(CAST(pos AS TEXT),'') || char(59) || COALESCE(name,'') || char(59) || COALESCE(rtrim(rtrim(CAST(qty AS TEXT),'0'),'.'),'')
            ) STORED
        );
        CREATE TABLE "notes" (
            "id" TEXT PRIMARY KEY, "created_at" TEXT, "updated_at" TEXT,
            "created_by" TEXT, "org_id" TEXT, "body" TEXT
        );
    `);
    const insLine = db.prepare(`INSERT INTO "lines" (id, created_at, updated_at, created_by, org_id, pos, name, qty, done, when_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`);
    const stamp = '2026-08-07T09:00:00.000Z';
    const many = db.transaction(() => {
        for (let i = 0; i < BIG_ROWS; i++) {
            insLine.run(`rec_${String(i).padStart(6, '0')}`, stamp, stamp, OWNER, 'org1',
                i, `Item ${i}`, 20, i % 2, stamp);
        }
    });
    many();
    db.prepare(`INSERT INTO "notes" (id, created_at, updated_at, created_by, org_id, body) VALUES (?,?,?,?,?,?)`)
        .run('rec_note1', stamp, stamp, OWNER, 'org1', 'hello');
    db.close();
    return file;
}

function deps(overrides = {}) {
    return {
        client,
        log: () => {},
        loadModel: async () => MODEL,
        streamBlob: async () => sqlitePath,
        openSqlite: (file) => new (require('better-sqlite3'))(file, { readonly: true, fileMustExist: true }),
        // No waiting in a test for a flush that is not coming.
        sleep: async () => {},
        ...overrides,
    };
}

// The migrator unlinks the blob it was handed (it is a temp download); give it
// a throwaway copy each time so the fixture survives every test.
function copyFixture() {
    const copy = path.join(os.tmpdir(), `beeflow-migrate-copy-${process.pid}-${Math.random().toString(16).slice(2)}.db`);
    fs.copyFileSync(sqlitePath, copy);
    return copy;
}

test('(setup) boot pglite + build the SQLite source', async () => {
    try {
        sqlitePath = buildSqliteFixture();
    } catch (e) {
        sqliteUsable = false;
        console.warn(`better-sqlite3 unavailable: ${e.message}`);
    }
    const { newPglite } = require('../testUtils/pgliteTemplate');
    pg = newPglite();
    await pg.exec("SET TIME ZONE 'UTC'");
    // The columns and tables of the real schema the move reads and writes
    // (stores/studioApp/schema.js, stores/studioAppData/schema.js).
    await pg.exec(`
        CREATE TABLE studio_apps (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
            name TEXT, engine TEXT NOT NULL DEFAULT 'sqlite',
            db_sha256 TEXT DEFAULT '', db_size BIGINT DEFAULT 0, data_model_version INT DEFAULT 0,
            engine_migration_error TEXT, engine_migrated_at TIMESTAMPTZ,
            engine_migration_problems JSONB, engine_migration_model_version INT,
            updated_at TIMESTAMPTZ DEFAULT NOW()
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
    if (sqlitePath) sqliteSha = sha256File(sqlitePath);
    await addApp(APP, 'Migrate me', { sha: sqliteSha });
});

/** An app row as the SQLite engine leaves it: the sha and size of its last flush. */
async function addApp(id, name, { sha = '', size = 0 } = {}) {
    await pg.query(`INSERT INTO studio_apps (id, user_id, name, db_sha256, db_size) VALUES ($1,$2,$3,$4,$5)`, [id, OWNER, name, sha, size]);
}

test.after(async () => {
    if (pg) await pg.close();
    if (sqlitePath) { try { fs.unlinkSync(sqlitePath); } catch { /* gone */ } }
});

function skipNoSqlite(t) {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return true; }
    return false;
}

// ── Pure helpers ────────────────────────────────────────────────────

test('translateComputedExpr rewrites the two SQLite idioms', () => {
    assert.strictEqual(translateComputedExpr("a || char(59) || b"), 'a || chr(59) || b');
    assert.strictEqual(
        translateComputedExpr("rtrim(rtrim(CAST(qty AS TEXT),'0'),'.')"),
        'trim_scale("qty")::text',
        'the REAL-trimming idiom must NOT survive: on NUMERIC it would turn 20 into 2',
    );
    assert.strictEqual(translateComputedExpr('lower(name)'), 'lower(name)', 'portable SQL is left alone');
});

test('coerceForPg types values the way Postgres columns need them', () => {
    const bool = { key: 'done', type: 'bool' };
    const num = { key: 'qty', type: 'number' };
    assert.strictEqual(coerceForPg(1, bool, []), true);
    assert.strictEqual(coerceForPg(0, bool, []), false);
    assert.strictEqual(coerceForPg('true', bool, []), true);
    assert.strictEqual(coerceForPg('12.5', num, []), 12.5);
    const problems = [];
    assert.strictEqual(coerceForPg('not a number', num, problems), null);
    assert.strictEqual(problems.length, 1, 'a junk value is reported, not silently zeroed');
    assert.strictEqual(coerceForPg(null, num, []), null);
});

// ── The migration itself ────────────────────────────────────────────

test('migrates every row, typed, with a working translated computed column', async (t) => {
    if (skipNoSqlite(t)) return;
    await client.query('BEGIN');
    const res = await _migrateOne(deps({ streamBlob: async () => copyFixture() }), { id: APP, user_id: OWNER, name: 'Migrate me', engine: 'sqlite' });
    await client.query('COMMIT');

    assert.strictEqual(res.status, 'migrated');
    assert.deepStrictEqual(res.tables.lines, { sqliteRows: BIG_ROWS, pgRows: BIG_ROWS }, 'batching copies everything exactly once');
    assert.deepStrictEqual(res.tables.notes, { sqliteRows: 1, pgRows: 1 });
    const pending = await pg.query(`SELECT id FROM "app_${APP}"."_retention_attachment_outbox"`);
    assert.deepStrictEqual(pending.rows, [{ id: 'pending-file' }]);

    const { rows } = await pg.query(`SELECT pos, name, qty, done, csv_line FROM "app_${APP}"."lines" WHERE id = 'rec_000007'`);
    assert.strictEqual(rows[0].done, true, 'SQLite 1 became a real boolean');
    assert.strictEqual(Number(rows[0].qty), 20);
    // The whole point of translating rather than copying: Postgres computes it.
    assert.strictEqual(rows[0].csv_line, '7;Item 7;20');

    const { rows: flag } = await pg.query(`SELECT engine FROM studio_apps WHERE id = $1`, [APP]);
    assert.strictEqual(flag[0].engine, 'pg', 'the interlock flips inside the same transaction');
});

test('an already-migrated app is skipped, never migrated twice', async (t) => {
    if (skipNoSqlite(t)) return;
    await client.query('BEGIN');
    const res = await _migrateOne(deps(), { id: APP, user_id: OWNER, engine: 'pg' });
    await client.query('ROLLBACK');
    assert.strictEqual(res.status, 'skipped');
    assert.match(res.reason, /already on the pg engine/);
});

test('an app already on pg is skipped before its SQLite backup is downloaded', async () => {
    const io = { streamBlob: async () => { throw new Error('downloaded the backup of a moved app'); }, getClient: async () => { throw new Error('opened a client'); }, openSqlite: () => null };
    const res = await migrateStudioApp(/** @type {any} */ (io), { id: APP, user_id: OWNER, engine: 'pg' });
    assert.strictEqual(res.status, 'skipped');
    assert.match(String(res.reason), /already on the pg engine/);
});

test('a stored computed expression Postgres refuses fails the move, names the field, and nothing of it stays', async (t) => {
    if (skipNoSqlite(t)) return;
    const APP2 = 'app-bbbb2222-cccc-3333-dddd-444444444444';
    await addApp(APP2, 'Odd expr', { sha: sqliteSha });

    // A function Postgres does not have: the app stays on SQLite until its owner fixes the field.
    const oddModel = {
        modelVersion: 1,
        tables: [{
            id: 'tbl_lines1', key: 'lines',
            fields: [
                ...LINE_FIELDS,
                {
                    id: 'fld_csv111', key: 'csv_line', type: 'computed',
                    computed: { type: 'text', stored: true, expr: 'no_such_function_in_postgres(pos)' },
                },
            ],
        }],
    };

    await client.query('BEGIN');
    const err = await _migrateOne(
        deps({ loadModel: async () => oddModel, streamBlob: async () => copyFixture() }),
        { id: APP2, user_id: OWNER, engine: 'sqlite' },
    ).then(() => null, (e) => e);
    await client.query('ROLLBACK');

    assert.ok(err, 'the move is refused, not demoted');
    assert.strictEqual(err.code, 'move_refused');
    assert.deepStrictEqual(err.problems.map((p) => `${p.table}.${p.field}`), ['lines.csv_line']);
    const { rows } = await pg.query(`SELECT engine FROM studio_apps WHERE id = $1`, [APP2]);
    assert.strictEqual(rows[0].engine, 'sqlite', 'the app stays where it was');
    const { rows: schemas } = await pg.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [`app_${APP2}`]);
    assert.strictEqual(schemas.length, 0, 'no schema, no table, no row');
});

test('REFUSES to migrate when the blob is unreadable but metadata says it has bytes', async (t) => {
    if (skipNoSqlite(t)) return;
    // The trap this closes, found on the real stack: object storage looked
    // absent (its client had not been initialised), so every app read as
    // "no blob" → zero rows copied → the count check compared 0 with 0 and
    // PASSED. A whole fleet would have been "migrated" into empty databases.
    const APP4 = 'app-dddd4444-eeee-5555-ffff-666666666666';
    // The size the row claims is read under the lock, from the row itself.
    await addApp(APP4, 'Unreadable', { size: 81920 });

    await client.query('BEGIN');
    await assert.rejects(
        _migrateOne(deps({ streamBlob: async () => null }), { id: APP4, user_id: OWNER, engine: 'sqlite', db_size: 81920 }),
        /refusing to migrate an app to an empty schema/,
    );
    await client.query('ROLLBACK');

    // An app that genuinely never had a database still migrates (size 0).
    await pg.query(`UPDATE studio_apps SET db_size = 0 WHERE id = $1`, [APP4]);
    await client.query('BEGIN');
    const res = await _migrateOne(
        deps({ streamBlob: async () => null, loadModel: async () => ({ modelVersion: 1, tables: [{ id: 'tbl_notes1', key: 'notes', fields: [{ id: 'fld_body11', key: 'body', type: 'text' }] }] }) }),
        { id: APP4, user_id: OWNER, engine: 'sqlite', db_size: 0 },
    );
    await client.query('ROLLBACK');
    assert.strictEqual(res.status, 'migrated');
    assert.deepStrictEqual(res.tables.notes, { sqliteRows: 0, pgRows: 0 });
});

test('a dry run leaves Postgres untouched and the app on sqlite', async (t) => {
    if (skipNoSqlite(t)) return;
    const APP3 = 'app-cccc3333-dddd-4444-eeee-555555555555';
    await addApp(APP3, 'Rehearsal', { sha: sqliteSha });

    await client.query('BEGIN');
    const res = await _migrateOne(deps({ streamBlob: async () => copyFixture() }), { id: APP3, user_id: OWNER, engine: 'sqlite' }, { dryRun: true });
    await client.query('ROLLBACK');

    assert.strictEqual(res.status, 'dry-run-ok');
    assert.deepStrictEqual(res.tables.lines, { sqliteRows: BIG_ROWS, pgRows: BIG_ROWS }, 'the rehearsal really copied and verified');
    const { rows: schemas } = await pg.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [`app_${APP3}`]);
    assert.strictEqual(schemas.length, 0, 'PG DDL is transactional — the rehearsal leaves NO residue');
    const { rows: flag } = await pg.query(`SELECT engine FROM studio_apps WHERE id = $1`, [APP3]);
    assert.strictEqual(flag[0].engine, 'sqlite', 'and the app is still served by the old engine');
});

// ── Fields without a column, links, indexes and foreign keys ────────

const T_ORD = 'tbl_orders1';
const T_CUS = 'tbl_custom1';
const T_TAG = 'tbl_tags001';
const T_EXT = 'tbl_extern1';

// `orders` comes BEFORE the tables it points at, as a model that grew over time has it.
const LINKED_MODEL = {
    modelVersion: 7,
    tables: [
        {
            id: T_ORD, key: 'orders', indexes: [{ fields: ['status'] }],
            fields: [
                { id: 'fld_ostat1', key: 'status', type: 'text' },
                { id: 'fld_ocust1', key: 'customer', type: 'relation', relation: { table: T_CUS } },
                { id: 'fld_oprnt1', key: 'parent_order', type: 'relation', relation: { table: T_ORD } },
                { id: 'fld_otags1', key: 'tags', type: 'relation', relation: { table: T_TAG, many: true } },
                { id: 'fld_oname1', key: 'customer_name', type: 'lookup', lookup: { relation: 'customer', field: 'name' } },
                { id: 'fld_odue01', key: 'due', type: 'date' },
                { id: 'fld_oamt01', key: 'amount', type: 'number' },
                // A relation to a linked table carries no foreign key (appStudio/datatableSource.js).
                { id: 'fld_oext01', key: 'ext_ref', type: 'relation', relation: { table: T_EXT, fk: false } },
            ],
        },
        {
            id: T_CUS, key: 'customers',
            fields: [
                { id: 'fld_cname1', key: 'name', type: 'text', unique: true },
                { id: 'fld_ccnt01', key: 'order_count', type: 'rollup', rollup: { table: T_ORD, relation: 'customer', fn: 'count' } },
            ],
        },
        { id: T_TAG, key: 'tags', fields: [{ id: 'fld_tlabl1', key: 'label', type: 'text' }] },
        // A linked table: its rows live in a datatable, the app's database has no table for it.
        { id: T_EXT, key: 'ext', source: { kind: 'datatable', datatableId: 'dt_1' }, fields: [{ id: 'fld_ename1', key: 'name', type: 'text' }] },
    ],
};
const ORDER_TAGS = junctionName(T_ORD, 'fld_otags1');

const SYS = `"id" TEXT PRIMARY KEY, "created_at" TEXT, "updated_at" TEXT, "created_by" TEXT, "org_id" TEXT`;
const STAMP = '2026-08-07T09:00:00.000Z';

/** A SQLite database built by `build(db, sys)`, where sys(id) are the five system values of a row. */
function sqliteFile(tag, build) {
    const Database = require('better-sqlite3');
    const file = tmpFile(tag);
    const db = new Database(file);
    build(db, (id) => [id, STAMP, STAMP, OWNER, 'org1']);
    db.close();
    return file;
}

function buildLinkedFixture() {
    return sqliteFile('linked', (db, sys) => {
        // No REFERENCES: a relation column added to a table with rows was never checked by SQLite.
        db.exec(`
            CREATE TABLE "customers" (${SYS}, "name" TEXT);
            CREATE TABLE "tags" (${SYS}, "label" TEXT);
            CREATE TABLE "orders" (${SYS}, "status" TEXT, "customer" TEXT, "parent_order" TEXT, "due" TEXT, "amount" REAL, "ext_ref" TEXT);
            CREATE TABLE "${ORDER_TAGS}" ("source_id" TEXT NOT NULL, "target_id" TEXT NOT NULL, PRIMARY KEY ("source_id", "target_id"));
        `);
        const cus = db.prepare(`INSERT INTO "customers" VALUES (?,?,?,?,?,?)`);
        cus.run(...sys('c1'), 'Acme');
        cus.run(...sys('c2'), 'Bolt');
        const tag = db.prepare(`INSERT INTO "tags" VALUES (?,?,?,?,?,?)`);
        tag.run(...sys('t1'), 'red');
        tag.run(...sys('t2'), 'blue');
        const ord = db.prepare(`INSERT INTO "orders" VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
        // o1 points at o3, a row that comes later; its customer exists.
        ord.run(...sys('o1'), 'open', 'c1', 'o3', '2026-03-01', 10.5, 'x9');
        // o2: a customer that is gone, a date that is not one, an empty amount.
        ord.run(...sys('o2'), 'open', 'c_gone', null, '31-12-2026', '', null);
        // o3: a parent order that is gone, an empty date, an amount that is not a number.
        ord.run(...sys('o3'), 'done', 'c2', 'o_gone', '', 'abc', null);
        const link = db.prepare(`INSERT INTO "${ORDER_TAGS}" VALUES (?,?)`);
        link.run('o1', 't1');
        link.run('o1', 't2');
        link.run('o3', 't_gone');
    });
}

const schemaOf = (appId) => `app_${appId}`;

/** What a schema holds, with the schema's own name taken out so two schemas compare. */
async function catalogueOf(schema) {
    const plain = (text) => String(text).split(`"${schema}".`).join('').split(`${schema}.`).join('');
    const columns = await pg.query(
        `SELECT table_name, column_name, data_type, is_nullable, column_default, is_generated, generation_expression
         FROM information_schema.columns WHERE table_schema = $1 AND table_name <> '_meta' ORDER BY table_name, ordinal_position`, [schema]);
    const indexes = await pg.query(
        `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename <> '_meta' ORDER BY tablename, indexname`, [schema]);
    const constraints = await pg.query(
        `SELECT r.relname AS tbl, c.conname, c.contype, pg_get_constraintdef(c.oid) AS def
         FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace JOIN pg_class r ON r.oid = c.conrelid
         WHERE n.nspname = $1 AND r.relname <> '_meta' ORDER BY r.relname, c.conname`, [schema]);
    return {
        columns: columns.rows,
        indexes: indexes.rows.map((r) => ({ ...r, indexdef: plain(r.indexdef) })),
        constraints: constraints.rows.map((r) => ({ ...r, def: plain(r.def) })),
    };
}

const APP5 = 'app-eeee5555-ffff-6666-aaaa-777777777777';

test('lookup, rollup and many-relation fields, a linked table, an index and foreign keys all arrive', async (t) => {
    if (skipNoSqlite(t)) return;
    const file = buildLinkedFixture();
    await addApp(APP5, 'Linked', { sha: sha256File(file) });

    await client.query('BEGIN');
    const res = await _migrateOne(deps({ loadModel: async () => LINKED_MODEL, streamBlob: async () => file }), { id: APP5, user_id: OWNER, engine: 'sqlite' });
    await client.query('COMMIT');

    assert.strictEqual(res.status, 'migrated');
    assert.deepStrictEqual(res.tables, {
        orders: { sqliteRows: 3, pgRows: 3 }, customers: { sqliteRows: 2, pgRows: 2 }, tags: { sqliteRows: 2, pgRows: 2 },
    }, 'every table with rows of its own, and no table for the linked one');
    assert.deepStrictEqual(res.junctions, { 'orders.tags': { sqliteRows: 3, pgRows: 2, dangling: 1 } },
        'the links of the many relation are copied; the link to a tag that is gone is left behind and counted');

    const schema = schemaOf(APP5);
    const cat = await catalogueOf(schema);
    const columnsOf = (table) => cat.columns.filter((c) => c.table_name === table).map((c) => c.column_name);
    assert.deepStrictEqual(columnsOf('orders'),
        ['id', 'created_at', 'updated_at', 'created_by', 'org_id', 'status', 'customer', 'parent_order', 'due', 'amount', 'ext_ref'],
        'the lookup and the many relation have no column');
    assert.deepStrictEqual(columnsOf('customers'), ['id', 'created_at', 'updated_at', 'created_by', 'org_id', 'name'], 'the rollup has no column');
    assert.deepStrictEqual(columnsOf('ext'), [], 'a linked table gets no table');

    const fks = cat.constraints.filter((c) => c.contype === 'f').map((c) => `${c.tbl}: ${c.def}`);
    assert.ok(fks.includes('orders: FOREIGN KEY (customer) REFERENCES customers(id)'), fks.join(' | '));
    assert.ok(fks.includes('orders: FOREIGN KEY (parent_order) REFERENCES orders(id)'), fks.join(' | '));
    assert.ok(!fks.some((f) => f.includes('ext_ref')), 'a relation that opted out of its foreign key gets none');
    assert.strictEqual(fks.filter((f) => f.startsWith(`${ORDER_TAGS}:`)).length, 2, 'the junction table points at both of its tables');
    const indexNames = cat.indexes.map((i) => i.indexname);
    assert.ok(indexNames.includes(tableIndexName(T_ORD, ['fld_ostat1'])), 'the declared index');
    assert.ok(indexNames.includes(`uq_${T_CUS}_fld_cname1`), 'the unique index');

    const { rows } = await pg.query(`SELECT id, customer, parent_order, due::text AS due, amount, ext_ref FROM "${schema}"."orders" ORDER BY id`);
    assert.deepStrictEqual(rows.map((r) => ({ ...r, amount: r.amount === null ? null : Number(r.amount) })), [
        { id: 'o1', customer: 'c1', parent_order: 'o3', due: '2026-03-01', amount: 10.5, ext_ref: 'x9' },
        { id: 'o2', customer: null, parent_order: null, due: null, amount: null, ext_ref: null },
        { id: 'o3', customer: 'c2', parent_order: null, due: null, amount: null, ext_ref: null },
    ], 'a row may point at a later row; a value that points nowhere or does not fit its type is empty');
    const links = await pg.query(`SELECT source_id, target_id FROM "${schema}"."${ORDER_TAGS}" ORDER BY target_id`);
    assert.deepStrictEqual(links.rows, [{ source_id: 'o1', target_id: 't1' }, { source_id: 'o1', target_id: 't2' }]);

    assert.deepStrictEqual(res.danglingRelations, [
        { table: 'orders', column: 'customer', rows: 1, sampleRowIds: ['o2'] },
        { table: 'orders', column: 'parent_order', rows: 1, sampleRowIds: ['o3'] },
    ]);
    assert.deepStrictEqual(res.coercionFallbacks.map((p) => `${p.rowId}.${p.column}`).sort(), ['o2.due', 'o3.amount'],
        'the junk date and the junk number are reported; an empty string is simply empty');
    assert.strictEqual(res.coercionCount, 2);
    const said = JSON.stringify(res);
    assert.ok(!said.includes('31-12-2026') && !said.includes('abc'), 'the report names rows and columns, never a value');
});

test('a moved app has the schema a new Postgres app with the same model has', async (t) => {
    if (skipNoSqlite(t)) return;
    // A new app's tables are created in the order of its model, parents first.
    const ordered = { tables: [T_CUS, T_TAG, T_ORD, T_EXT].map((id) => LINKED_MODEL.tables.find((tb) => tb.id === id)) };
    await client.query('BEGIN');
    try {
        await client.query('CREATE SCHEMA fresh_cmp');
        await client.query('SET LOCAL search_path = fresh_cmp, pg_temp');
        for (const sql of planMigration({ tables: [] }, ordered, { dialect: 'pg' }).statements) await client.query(sql);
        await client.query('SET LOCAL search_path = DEFAULT');
        const fresh = await catalogueOf('fresh_cmp');
        const moved = await catalogueOf(schemaOf(APP5));
        const sorted = (rows) => rows.map((r) => JSON.stringify(r)).sort();
        assert.deepStrictEqual(sorted(moved.indexes), sorted(fresh.indexes));
        assert.deepStrictEqual(sorted(moved.constraints), sorted(fresh.constraints), 'foreign keys included, under the same names');
        assert.deepStrictEqual(sorted(moved.columns), sorted(fresh.columns));
    } finally {
        await client.query('ROLLBACK');
    }
});

// ── Apps with nothing to copy ───────────────────────────────────────

test('an app without a data model, or without tables, moves too', async () => {
    const NONE = 'app-ffff6666-aaaa-7777-bbbb-888888888888';
    const EMPTY = 'app-ffff6666-aaaa-7777-bbbb-999999999999';
    await addApp(NONE, 'No model');
    await addApp(EMPTY, 'No tables');
    let downloads = 0;
    const noBlob = async () => { downloads += 1; return null; };

    await client.query('BEGIN');
    const none = await _migrateOne(deps({ loadModel: async () => null, streamBlob: noBlob }), { id: NONE, user_id: OWNER, engine: 'sqlite' });
    const empty = await _migrateOne(deps({ loadModel: async () => ({ modelVersion: 2, tables: [] }), streamBlob: noBlob }), { id: EMPTY, user_id: OWNER, engine: 'sqlite' });
    await client.query('COMMIT');

    assert.strictEqual(none.status, 'migrated');
    assert.strictEqual(empty.status, 'migrated');
    assert.strictEqual(downloads, 0, 'nothing to copy, so no file is read');
    const { rows } = await pg.query(`SELECT id, engine, db_sha256, engine_migrated_at FROM studio_apps WHERE id = ANY($1::text[]) ORDER BY id`, [[NONE, EMPTY]]);
    assert.deepStrictEqual(rows.map((r) => [r.engine, r.db_sha256, r.engine_migrated_at !== null]), [['pg', MIGRATED_SHA, true], ['pg', MIGRATED_SHA, true]],
        'on a Postgres server an app left on sqlite could never get its first table');
    const schemas = await pg.query(`SELECT schema_name FROM information_schema.schemata WHERE schema_name = ANY($1::text[])`, [[schemaOf(NONE), schemaOf(EMPTY)]]);
    assert.strictEqual(schemas.rows.length, 2, 'each has its (empty) schema');
});

// ── Two movers, and a server still writing SQLite ───────────────────

const NOTES_MODEL = { modelVersion: 1, tables: [{ id: 'tbl_notes1', key: 'notes', fields: [{ id: 'fld_body11', key: 'body', type: 'text' }] }] };

function buildNotesFixture(body = 'hello') {
    return sqliteFile('notes', (db, sys) => {
        db.exec(`CREATE TABLE "notes" (${SYS}, "body" TEXT)`);
        db.prepare(`INSERT INTO "notes" VALUES (?,?,?,?,?,?)`).run(...sys('rec_note1'), body);
    });
}

test('a move preserves the active policy and prevents resubmitting a committed transaction', async (t) => {
    if (skipNoSqlite(t)) return;
    const { installSqlite, enforceSqlite } = require('../stores/lib/appRuleTransactions.mts');
    const { migrationPolicy } = require('../stores/lib/businessRules/lifecycle.mts');
    const { pgRulesEngine } = require('../stores/lib/businessRules/rules.testkit');
    const { asWriter } = require('../stores/lib/businessRules/actor.mts');
    const id = 'app-aaaa7777-bbbb-8888-cccc-000000000022';
    const rule = { kind: 'check', id: 'rule_a', tableId: 'tbl_notes1', field: 'body', op: 'ne', value: 'blocked', message: 'Refused', name: 'Check' };
    const model = { ...NOTES_MODEL, modelVersion: 3, businessRules: { active: [rule], activeVersion: 1 } };
    const operation = require('../core/packaging/definitionHash.mts').hashDefinition(['request']);
    const file = sqliteFile('protected', (db, sys) => {
        db.exec(`CREATE TABLE "notes" (${SYS}, "body" TEXT)`);
        installSqlite(db, migrationPolicy(undefined, model));
        enforceSqlite(db, { operation }, () => db.prepare('INSERT INTO notes VALUES (?,?,?,?,?,?)').run(...sys('one'), 'saved'));
    });
    await addApp(id, 'Protected', { sha: sha256File(file) });
    await client.query('BEGIN');
    await _migrateOne(deps({ loadModel: async () => model, streamBlob: async () => file }), { id, user_id: OWNER, engine: 'sqlite' });
    await client.query('COMMIT');
    const db = pgRulesEngine(async () => ({ query: client.query.bind(client), release() {} }), { assertAccess: async () => {} });
    const update = value => db.exec(OWNER, id, 'UPDATE notes SET body=?', [value]);
    await assert.rejects(() => update('blocked'), { code: 'business_rule' });
    await assert.rejects(() => asWriter(id, {}, [], () => update('duplicate'), { operation }), { code: 'transaction_duplicate' });
});

test('a second mover that waited for the lock finds the app moved and leaves it', async (t) => {
    if (skipNoSqlite(t)) return;
    const RACE = 'app-aaaa7777-bbbb-8888-cccc-000000000001';
    const file = buildNotesFixture();
    await addApp(RACE, 'Race', { sha: sha256File(file) });
    // Both movers read the app list before either took the lock: both hold a row that says sqlite.
    const stale = { id: RACE, user_id: OWNER, engine: 'sqlite' };

    await client.query('BEGIN');
    const first = await _migrateOne(deps({ loadModel: async () => NOTES_MODEL, streamBlob: async () => file }), stale);
    await client.query('COMMIT');
    assert.strictEqual(first.status, 'migrated');

    let downloads = 0;
    await client.query('BEGIN');
    const second = await _migrateOne(deps({ loadModel: async () => NOTES_MODEL, streamBlob: async () => { downloads += 1; return buildNotesFixture(); } }), stale);
    await client.query('COMMIT');
    assert.strictEqual(second.status, 'skipped', 'the row is read again under the lock');
    assert.match(second.reason, /already on the pg engine/);
    assert.strictEqual(downloads, 0);
    const { rows } = await pg.query(`SELECT COUNT(*)::int AS n FROM "${schemaOf(RACE)}"."notes"`);
    assert.strictEqual(rows[0].n, 1, 'no row was copied twice');
});

test('a file that is not the one the app row names is refused, after one more read', async (t) => {
    if (skipNoSqlite(t)) return;
    const STALE = 'app-aaaa7777-bbbb-8888-cccc-000000000002';
    const newest = buildNotesFixture('the last flush');
    await addApp(STALE, 'Stale file', { sha: sha256File(newest) });
    fs.unlinkSync(newest);
    const handed = [];
    const older = async () => { const made = buildNotesFixture('an older flush'); handed.push(made); return made; };

    await client.query('BEGIN');
    await assert.rejects(
        _migrateOne(deps({ loadModel: async () => NOTES_MODEL, streamBlob: older }), { id: STALE, user_id: OWNER, engine: 'sqlite' }),
        /not the one the app row names/,
    );
    await client.query('ROLLBACK');
    assert.strictEqual(handed.length, 2, 'read once more, for a flush that was landing');
    assert.deepStrictEqual(handed.filter((made) => fs.existsSync(made)), [], 'the temp files are removed');
    const { rows } = await pg.query(`SELECT engine FROM studio_apps WHERE id = $1`, [STALE]);
    assert.strictEqual(rows[0].engine, 'sqlite');
});

test('a flush that lands between the download and the lock is picked up by the second read', async (t) => {
    if (skipNoSqlite(t)) return;
    const LANDING = 'app-aaaa7777-bbbb-8888-cccc-000000000003';
    const flushed = buildNotesFixture('after the flush');
    await addApp(LANDING, 'Landing', { sha: sha256File(flushed) });
    const reads = [buildNotesFixture('before the flush'), flushed];

    await client.query('BEGIN');
    const res = await _migrateOne(deps({ loadModel: async () => NOTES_MODEL, streamBlob: async () => reads.shift() }), { id: LANDING, user_id: OWNER, engine: 'sqlite' });
    await client.query('COMMIT');
    assert.strictEqual(res.status, 'migrated');
    const { rows } = await pg.query(`SELECT body FROM "${schemaOf(LANDING)}"."notes"`);
    assert.deepStrictEqual(rows, [{ body: 'after the flush' }]);
});

test('the move leaves a sha no SQLite file has, so a late flush of a SQLite server is refused', async (t) => {
    if (skipNoSqlite(t)) return;
    const { rows } = await pg.query(`SELECT db_sha256, engine_migration_error FROM studio_apps WHERE id = $1`, [APP]);
    assert.strictEqual(rows[0].db_sha256, MIGRATED_SHA);
    // The flush gate of the SQLite engine (stores/lib/sqliteBlobFlush.js): a compare-and-set on the sha it loaded.
    const gate = await rawQuery(
        `UPDATE studio_apps SET db_sha256 = $1 WHERE id = $2 AND COALESCE(db_sha256, '') = $3`, ['f'.repeat(64), APP, sqliteSha]);
    assert.strictEqual(gate.rowCount, 0, 'the stale handle is poisoned instead of writing a file nobody reads');
});

test('--ignore-sha moves the file that is there (an operator\'s decision), and says so', async (t) => {
    if (skipNoSqlite(t)) return;
    const FORCED = 'app-aaaa7777-bbbb-8888-cccc-000000000004';
    await addApp(FORCED, 'Forced', { sha: 'a'.repeat(64) });
    await client.query('BEGIN');
    const res = await _migrateOne(deps({ loadModel: async () => NOTES_MODEL, streamBlob: async () => buildNotesFixture() }),
        { id: FORCED, user_id: OWNER, engine: 'sqlite' }, { ignoreSha: true });
    await client.query('COMMIT');
    assert.strictEqual(res.status, 'migrated');
    assert.ok(res.notes.some((n) => /not the one the app row names/.test(n)));
    assert.strictEqual(parseArgs(['--app', 'x', '--ignore-sha']).ignoreSha, true);
    assert.strictEqual(parseArgs(['--all']).ignoreSha, false);
});

// ── One computed field Postgres refuses ─────────────────────────────

test('only the computed field Postgres refuses is named and nothing about the app changes; with the expression fixed the app moves and both fields compute', async (t) => {
    if (skipNoSqlite(t)) return;
    const DEMO = 'app-bbbb8888-cccc-9999-dddd-000000000001';
    const modelWith = (oddExpr) => ({
        tables: [{
            id: 'tbl_items01', key: 'items',
            fields: [
                { id: 'fld_iname1', key: 'name', type: 'text' },
                { id: 'fld_ipos01', key: 'pos', type: 'number', subtype: 'integer' },
                { id: 'fld_ilow01', key: 'name_lower', name: 'Lower', type: 'computed', computed: { type: 'text', stored: true, expr: 'lower(name)' } },
                { id: 'fld_ibad01', key: 'odd', name: 'Odd', type: 'computed', computed: { type: 'integer', stored: true, expr: oddExpr } },
            ],
        }],
    });
    const model = modelWith('no_such_function_in_postgres(pos)');
    const file = sqliteFile('refused', (db, sys) => {
        db.exec(`CREATE TABLE "items" (${SYS}, "name" TEXT, "pos" INTEGER,
            "name_lower" TEXT GENERATED ALWAYS AS (lower(name)) STORED, "odd" INTEGER GENERATED ALWAYS AS (pos * 2) STORED)`);
        db.prepare(`INSERT INTO "items" ("id","created_at","updated_at","created_by","org_id","name","pos") VALUES (?,?,?,?,?,?,?)`).run(...sys('i1'), 'Alpha', 21);
    });
    // The mover removes the file it was handed: every try gets a copy.
    const copy = () => { const c = tmpFile('refused-copy'); fs.copyFileSync(file, c); return c; };
    await addApp(DEMO, 'One bad field', { sha: sha256File(file) });
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1,$2,$3::jsonb,$4)`, [DEMO, OWNER, JSON.stringify(model), 5]);
    await pg.query(`UPDATE studio_apps SET data_model_version = 5 WHERE id = $1`, [DEMO]);
    const schema = schemaOf(DEMO);

    await client.query('BEGIN');
    // No loadModel: the model is read from its row, under the lock.
    const err = await _migrateOne(deps({ loadModel: undefined, streamBlob: async () => copy() }), { id: DEMO, user_id: OWNER, engine: 'sqlite' })
        .then(() => null, (e) => e);
    await client.query('ROLLBACK');

    assert.ok(err, 'the move fails instead of turning the field into a plain one');
    assert.deepStrictEqual(err.problems.map((p) => `${p.table}.${p.field}`), ['items.odd'], 'the field that works is not named');
    const meta = await pg.query(`SELECT model, model_version FROM studio_app_data_meta WHERE app_id = $1`, [DEMO]);
    assert.deepStrictEqual(meta.rows[0].model, model, 'the model is left as the owner made it');
    assert.strictEqual(meta.rows[0].model_version, 5);
    const app = await pg.query(`SELECT engine FROM studio_apps WHERE id = $1`, [DEMO]);
    assert.strictEqual(app.rows[0].engine, 'sqlite');
    assert.strictEqual((await pg.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [schema])).rows.length, 0);

    // With an expression Postgres takes, the app moves.
    await pg.query(`UPDATE studio_app_data_meta SET model = $2::jsonb WHERE app_id = $1`, [DEMO, JSON.stringify(modelWith('pos * 2'))]);
    await client.query('BEGIN');
    const res = await _migrateOne(deps({ loadModel: undefined, streamBlob: async () => copy() }), { id: DEMO, user_id: OWNER, engine: 'sqlite' });
    await client.query('COMMIT');
    try { fs.unlinkSync(file); } catch { /* gone */ }

    assert.strictEqual(res.status, 'migrated');
    const cols = await pg.query(`SELECT column_name, data_type, is_generated FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'items' AND column_name IN ('name_lower','odd') ORDER BY column_name`, [schema]);
    assert.deepStrictEqual(cols.rows, [
        { column_name: 'name_lower', data_type: 'text', is_generated: 'NEVER' },
        { column_name: 'odd', data_type: 'bigint', is_generated: 'NEVER' },
    ], 'plain columns: the trigger of the table assigns them');
    const { rows } = await pg.query(`SELECT name_lower, odd FROM "${schema}"."items"`);
    assert.strictEqual(rows[0].name_lower, 'alpha');
    assert.strictEqual(Number(rows[0].odd), 42);
    // A new row is computed by Postgres.
    await pg.query(`INSERT INTO "${schema}"."items" (id, name, pos) VALUES ('i2', 'Beta', 4)`);
    const added = await pg.query(`SELECT name_lower, odd FROM "${schema}"."items" WHERE id = 'i2'`);
    assert.deepStrictEqual([added.rows[0].name_lower, Number(added.rows[0].odd)], ['beta', 8]);
});

// ── What was cached about the rows ──────────────────────────────────

test('the stored dataset results go and every table\'s data version moves on, in the same transaction', async (t) => {
    if (skipNoSqlite(t)) return;
    const CACHED = 'app-bbbb8888-cccc-9999-dddd-000000000002';
    const file = buildNotesFixture();
    await addApp(CACHED, 'Cached', { sha: sha256File(file) });
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version)
        VALUES ($1,$2,$3::jsonb,1)`, [CACHED, OWNER, JSON.stringify({ tables: NOTES_MODEL.tables })]);
    await pg.query(`INSERT INTO studio_app_table_stats (app_id, table_key, data_version, row_count)
        VALUES ($1, 'notes', 4, 99), ($1, 'gone', 2, NULL)`, [CACHED]);
    await pg.query(`INSERT INTO studio_app_datasets (id, app_id) VALUES ('ds_cached', $1), ('ds_other', 'another-app')`, [CACHED]);
    await pg.query(`INSERT INTO studio_app_dataset_cache (id, dataset_id) VALUES ('c1', 'ds_cached'), ('c2', 'ds_cached'), ('c3', 'ds_other')`);

    await client.query('BEGIN');
    await _migrateOne(deps({ loadModel: undefined, streamBlob: async () => file }), { id: CACHED, user_id: OWNER, engine: 'sqlite' });
    const inside = await pg.query(`SELECT id FROM studio_app_dataset_cache ORDER BY id`);
    await client.query('COMMIT');

    assert.deepStrictEqual(inside.rows, [{ id: 'c3' }], 'results SQLite computed (week labels, 0/1 for yes/no) never outlive the switch; another app is left alone');
    const stats = await pg.query(`SELECT table_key, data_version, row_count FROM studio_app_table_stats WHERE app_id = $1 ORDER BY table_key`, [CACHED]);
    assert.deepStrictEqual(stats.rows.map((r) => [r.table_key, Number(r.data_version), r.row_count === null ? null : Number(r.row_count)]),
        [['gone', 3, null], ['notes', 5, 1]], 'every data version moves on; the row counts are the ones just counted');
});

// ── A value that fits nowhere ───────────────────────────────────────

test('values are brought to the type of their field, and a value that cannot be is empty and reported', () => {
    const problems = [];
    const date = { key: 'due', type: 'date' };
    const when = { key: 'seen', type: 'datetime' };
    const whole = { key: 'stock', type: 'number', subtype: 'integer' };
    assert.strictEqual(coerceForPg('', { key: 'qty', type: 'number' }, problems), null);
    assert.strictEqual(coerceForPg('', date, problems), null);
    assert.strictEqual(coerceForPg('', when, problems), null);
    assert.strictEqual(coerceForPg('', { key: 'ref', type: 'relation' }, problems), null);
    assert.strictEqual(coerceForPg('2026-02-28', date, problems), '2026-02-28');
    assert.strictEqual(coerceForPg('2026-08-07T09:00:00.000Z', date, problems), '2026-08-07', 'a timestamp in a date field gives its day');
    assert.strictEqual(coerceForPg('2026-08-07T09:00:00.000Z', when, problems), '2026-08-07T09:00:00.000Z');
    assert.strictEqual(coerceForPg('2026-08-07 09:00', when, problems), '2026-08-07 09:00');
    assert.deepStrictEqual(problems, [], 'nothing so far is a problem');

    assert.strictEqual(coerceForPg('31-12-2026', date, problems), null);
    assert.strictEqual(coerceForPg('2026-02-30', date, problems), null, 'a day that is not in the calendar');
    assert.strictEqual(coerceForPg('yesterday', when, problems), null);
    assert.strictEqual(coerceForPg(1.6, whole, problems), 2, 'SQLite kept a fraction in a whole-number column; Postgres cannot');
    assert.strictEqual(coerceForPg('a\u0000b', { key: 'note', type: 'text' }, problems), 'ab', 'Postgres text cannot hold a NUL');
    assert.strictEqual(coerceForPg(Buffer.from('x'), { key: 'note', type: 'text' }, problems), null);
    assert.strictEqual(coerceForPg('maybe', { key: 'done', type: 'bool' }, problems), null);
    assert.deepStrictEqual(problems.map((p) => p.column), ['due', 'due', 'seen', 'stock', 'note', 'note', 'done']);
    assert.ok(!JSON.stringify(problems).includes('31-12-2026') && !JSON.stringify(problems).includes('yesterday'), 'a reason never repeats the value');
});

test('a row Postgres refuses fails the app with the row named and its values left out', async (t) => {
    if (skipNoSqlite(t)) return;
    const REFUSED = 'app-bbbb8888-cccc-9999-dddd-000000000003';
    // A unique field that SQLite never enforced (no index there) holds the same value twice.
    // A required field no longer refuses anything: the move plans its columns nullable.
    const model = { modelVersion: 1, tables: [{ id: 'tbl_visits1', key: 'visits', fields: [{ id: 'fld_von001', key: 'room', type: 'text', unique: true }] }] };
    const file = sqliteFile('refused', (db, sys) => {
        db.exec(`CREATE TABLE "visits" (${SYS}, "room" TEXT)`);
        const ins = db.prepare(`INSERT INTO "visits" VALUES (?,?,?,?,?,?)`);
        ins.run(...sys('v1'), 'room in spring');
        ins.run(...sys('v2'), 'room in spring');
    });
    await addApp(REFUSED, 'Refused', { sha: sha256File(file) });
    await client.query('BEGIN');
    await assert.rejects(
        _migrateOne(deps({ loadModel: async () => model, streamBlob: async () => file }), { id: REFUSED, user_id: OWNER, engine: 'sqlite' }),
        (/** @type {Error} */ err) => {
            assert.match(err.message, /row v2 of table "visits" was refused by Postgres \(SQLSTATE 23505/);
            assert.ok(!err.message.includes('spring'));
            return true;
        },
    );
    await client.query('ROLLBACK');
    const { rows } = await pg.query(`SELECT engine FROM studio_apps WHERE id = $1`, [REFUSED]);
    assert.strictEqual(rows[0].engine, 'sqlite', 'the app stays where it was');
});

// ── A large table ───────────────────────────────────────────────────

test('a table of 50,000 rows is copied in batches, in reasonable time', async (t) => {
    if (skipNoSqlite(t)) return;
    const BIG = 'app-cccc9999-dddd-0000-eeee-000000000001';
    const ROWS = 50_000;
    const model = {
        modelVersion: 3,
        tables: [{
            id: 'tbl_prices1', key: 'prices', indexes: [{ fields: ['supplier'] }],
            fields: [
                { id: 'fld_pno001', key: 'order_no', type: 'text', unique: true },
                { id: 'fld_pdesc1', key: 'description', type: 'text' },
                { id: 'fld_pprice', key: 'price', type: 'number' },
                { id: 'fld_pstock', key: 'stock', type: 'number', subtype: 'integer' },
                { id: 'fld_pactiv', key: 'active', type: 'bool' },
                { id: 'fld_pfrom1', key: 'valid_from', type: 'date' },
                { id: 'fld_pseen1', key: 'seen_at', type: 'datetime' },
                { id: 'fld_psupp1', key: 'supplier', type: 'text' },
            ],
        }],
    };
    const file = sqliteFile('big', (db, sys) => {
        db.exec(`CREATE TABLE "prices" (${SYS}, "order_no" TEXT, "description" TEXT, "price" REAL, "stock" INTEGER, "active" INTEGER, "valid_from" TEXT, "seen_at" TEXT, "supplier" TEXT)`);
        const ins = db.prepare(`INSERT INTO "prices" VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        db.transaction(() => {
            for (let i = 0; i < ROWS; i++) {
                ins.run(...sys(`rec_${String(i).padStart(6, '0')}`), `NO-${i}`, `STORAGE UNIT ${i % 97} ROWS 3X H35 + A GL`, 12.5 + (i % 400), i % 60, i % 2, '2026-01-05', STAMP, `supplier-${i % 12}`);
            }
        })();
    });
    await addApp(BIG, 'Price list', { sha: sha256File(file) });

    const started = Date.now();
    await client.query('BEGIN');
    const res = await _migrateOne(deps({ loadModel: async () => model, streamBlob: async () => file }), { id: BIG, user_id: OWNER, engine: 'sqlite' });
    await client.query('COMMIT');
    const ms = Date.now() - started;
    t.diagnostic(`${ROWS} rows moved in ${ms} ms (in-process Postgres)`);

    assert.deepStrictEqual(res.tables.prices, { sqliteRows: ROWS, pgRows: ROWS });
    assert.strictEqual(res.coercionCount, 0);
    assert.ok(ms < 120_000, `${ms} ms`);
    const { rows } = await pg.query(`SELECT order_no, price, stock, active, valid_from::text AS valid_from FROM "${schemaOf(BIG)}"."prices" WHERE id = 'rec_049999'`);
    assert.deepStrictEqual({ ...rows[0], price: Number(rows[0].price), stock: Number(rows[0].stock) },
        { order_no: 'NO-49999', price: 12.5 + (49999 % 400), stock: 49999 % 60, active: true, valid_from: '2026-01-05' });
});

// ── One app start to end, and a pass over all of them ───────────────

test('migrateStudioApp downloads the file before its transaction, commits, and removes the file', async (t) => {
    if (skipNoSqlite(t)) return;
    const WHOLE = 'app-dddd0000-eeee-1111-ffff-000000000001';
    const file = buildNotesFixture();
    await addApp(WHOLE, 'Whole', { sha: sha256File(file) });
    const order = [];
    const io = {
        getClient: async () => ({
            query: (sql, params) => { if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) order.push(sql); return rawQuery(sql, params); },
            release: () => order.push('release'),
        }),
        streamBlob: async () => { order.push('download'); return { path: file, sha256: sha256File(file) }; },
        openSqlite: deps().openSqlite,
        loadModel: async () => NOTES_MODEL,
    };
    const res = await migrateStudioApp(io, { id: WHOLE, user_id: OWNER, engine: 'sqlite' });
    assert.strictEqual(res.status, 'migrated');
    assert.deepStrictEqual(order, ['download', 'BEGIN', 'COMMIT', 'release'], 'a slow object store never holds a transaction open');
    assert.ok(!fs.existsSync(file));

    // A dry run does all of it and rolls back.
    const DRY = 'app-dddd0000-eeee-1111-ffff-000000000002';
    const dryFile = buildNotesFixture();
    await addApp(DRY, 'Dry', { sha: sha256File(dryFile) });
    order.length = 0;
    const dry = await migrateStudioApp({ ...io, streamBlob: async () => dryFile }, { id: DRY, user_id: OWNER, engine: 'sqlite' }, { dryRun: true });
    assert.strictEqual(dry.status, 'dry-run-ok');
    assert.deepStrictEqual(order, ['BEGIN', 'ROLLBACK', 'release']);
    const { rows } = await pg.query(`SELECT engine FROM studio_apps WHERE id = $1`, [DRY]);
    assert.strictEqual(rows[0].engine, 'sqlite');

    // A failure before the transaction leaves no file either.
    const failFile = buildNotesFixture();
    await assert.rejects(migrateStudioApp({ ...io, streamBlob: async () => failFile, getClient: async () => { throw new Error('pool is closed'); } },
        { id: DRY, user_id: OWNER, engine: 'sqlite' }), /pool is closed/);
    assert.ok(!fs.existsSync(failFile));
});

test('a pass moves app after app: one that fails is recorded and does not stop the next', async () => {
    const calls = [];
    /** @param {string} id @param {'migrated' | 'skipped'} [status] @returns {import('../core/dataEngine/studioPgMigration.mts').MigrationResult} */
    const moved = (id, status = 'migrated') => ({
        id, name: null, status, tables: {}, junctions: {}, coercionFallbacks: [], coercionCount: 0, danglingRelations: [], notes: [],
    });
    const summary = await runMigrationPass({
        listApps: async ({ onlyNew }) => { calls.push(`list onlyNew=${onlyNew}`); return [{ id: 'a1', user_id: 'u' }, { id: 'a2', user_id: 'u' }, { id: 'a3', user_id: 'u' }]; },
        migrateApp: async (app) => {
            calls.push(`move ${app.id}`);
            if (app.id === 'a2') throw new Error('row count mismatch for lines: sqlite 3 vs pg 2');
            return app.id === 'a3' ? moved('a3', 'skipped') : moved(app.id);
        },
        afterCommit: async (id) => { calls.push(`invalidate ${id}`); },
        recordFailure: async (app, message) => { calls.push(`record ${app.id}: ${message}`); },
        warn: () => {},
    });
    assert.deepStrictEqual(calls, [
        'list onlyNew=false',
        'move a1', 'invalidate a1',
        'move a2', 'record a2: row count mismatch for lines: sqlite 3 vs pg 2',
        'move a3', 'invalidate a3',
    ]);
    assert.deepStrictEqual({ ...summary, ms: 0 }, {
        total: 3, migrated: 1, skipped: 1, failed: [{ id: 'a2', error: 'row count mismatch for lines: sqlite 3 vs pg 2' }], valueProblems: 0, ms: 0,
    });
});

// ── The idioms SQLite reads loosely ─────────────────────────────────

test('a table of 2000 rows whose stored computed fields use a bool as 0/1, IS NOT and a lenient CAST moves with the values SQLite computed', async (t) => {
    if (skipNoSqlite(t)) return;
    const IDI = 'app-bbbb8888-cccc-9999-dddd-0000000000f3';
    const ROWS = 2000;
    const computed = (id, key, expr) => ({ id, key, type: 'computed', computed: { type: 'integer', stored: true, expr } });
    const E_READY = 'COALESCE(done, 0) = 1';
    const E_NOT = "kind IS NOT 'part'";
    const E_LEAD = 'CAST(SUBSTR(code_text, 1, 2) AS INTEGER)';
    const model = { modelVersion: 1, tables: [{ id: 'tbl_parts01', key: 'parts', fields: [
        { id: 'fld_pkind01', key: 'kind', type: 'text' },
        { id: 'fld_pdone01', key: 'done', type: 'bool' },
        { id: 'fld_pcode01', key: 'code_text', type: 'text' },
        computed('fld_pread01', 'is_ready', E_READY),
        computed('fld_pplus01', 'done_plus', 'done + 1'),
        computed('fld_pnot001', 'not_part', E_NOT),
        computed('fld_plead01', 'lead_num', E_LEAD),
    ] }] };
    const codes = ['X1', '', ' 8', '-3x', null, '12abc', '7', '45'];
    const kinds = ['part', 'kit', null, 'part'];
    const file = sqliteFile('idioms', (db, sys) => {
        db.exec(`CREATE TABLE "parts" (${SYS}, "kind" TEXT, "done" INTEGER, "code_text" TEXT,
            "is_ready" INTEGER GENERATED ALWAYS AS (${E_READY}) STORED,
            "done_plus" INTEGER GENERATED ALWAYS AS (done + 1) STORED,
            "not_part" INTEGER GENERATED ALWAYS AS (${E_NOT}) STORED,
            "lead_num" INTEGER GENERATED ALWAYS AS (${E_LEAD}) STORED)`);
        const ins = db.prepare(`INSERT INTO "parts" ("id","created_at","updated_at","created_by","org_id","kind","done","code_text") VALUES (?,?,?,?,?,?,?,?)`);
        db.transaction(() => {
            for (let i = 0; i < ROWS; i++) ins.run(...sys(`rec_${String(i).padStart(5, '0')}`), kinds[i % kinds.length], [0, 1, null][i % 3], codes[i % codes.length]);
        })();
    });
    const Database = require('better-sqlite3');
    const src = new Database(file, { readonly: true });
    const expected = src.prepare('SELECT id, is_ready, done_plus, not_part, lead_num FROM parts ORDER BY id').all();
    src.close();
    assert.strictEqual(expected.length, ROWS);
    await addApp(IDI, 'Idioms', { sha: sha256File(file) });
    const copy = () => { const c = tmpFile('idioms-copy'); fs.copyFileSync(file, c); return c; };

    await client.query('BEGIN');
    const res = await _migrateOne(deps({ loadModel: async () => model, streamBlob: async () => copy() }), { id: IDI, user_id: OWNER, engine: 'sqlite' })
        .then((r) => r, (/** @type {Error & { code?: string, problems?: Array<{ table: string, field: string | null, reason: string, detail?: string }> }} */ e) => e);
    if (res instanceof Error) { await client.query('ROLLBACK'); assert.fail(`${res.code}: ${(res.problems || []).map((p) => `${p.table}.${p.field} ${p.reason} ${p.detail || ''}`).join(' | ') || res.message}`); }
    await client.query('COMMIT');
    try { fs.unlinkSync(file); } catch { /* gone */ }

    assert.strictEqual(res.status, 'migrated');
    const { rows } = await pg.query(`SELECT id, is_ready, done_plus, not_part, lead_num FROM "${schemaOf(IDI)}"."parts" ORDER BY id`);
    const num = (v) => (v === null || v === undefined ? null : Number(v));
    const shape = (r) => ({ id: r.id, is_ready: num(r.is_ready), done_plus: num(r.done_plus), not_part: num(r.not_part), lead_num: num(r.lead_num) });
    assert.strictEqual(rows.length, ROWS);
    assert.deepStrictEqual(rows.map(shape), expected.map(shape), 'every stored value is what SQLite computed');
});
