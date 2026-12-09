// @typecheck
/**
 * What the move from SQLite to Postgres does with a stored computed field Postgres refuses:
 * the app's move FAILS, nothing of the model changes, and the failure names the field, the
 * table and a fixed reason. A field is never silently turned into a plain one on the way.
 *
 * Real Postgres (PGlite) and a real SQLite source (better-sqlite3), as the move test does.
 *
 * Run: cd server && node --test core/dataEngine/studioPgMigrationPolicy.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.STUDIO_APP_ENGINE = 'pg';

const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { migrateOneInTx } = require('./studioPgMigration.mts');
const { createSchemaObjects } = require('./studioPgMigrationSchema.mts');
const { MoveRefusedError } = require('./studioPgMoveProblems.mts');
const { planMigration } = require('./dataModel/migrationPlan');
const { HttpError } = require('../http/errors');

const OWNER = 'owner-P';
const SYS = `"id" TEXT PRIMARY KEY, "created_at" TEXT, "updated_at" TEXT, "created_by" TEXT, "org_id" TEXT`;
const STAMP = '2026-08-07T09:00:00.000Z';

/** @type {any} */
let pg = null;
let sqliteUsable = true;
const client = { query: (/** @type {string} */ sql, /** @type {unknown[]} */ params = []) => pgliteQuery(pg)(sql, params) };

const sha256File = (/** @type {string} */ file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** A SQLite file built by `build(db, sys)`; sys(id) gives the five system values of a row. */
function sqliteFile(/** @type {string} */ tag, /** @type {(db: any, sys: (id: string) => unknown[]) => void} */ build) {
    const Database = require('better-sqlite3');
    const file = path.join(os.tmpdir(), `beeflow-policy-${tag}-${process.pid}-${Math.random().toString(16).slice(2)}.db`);
    const db = new Database(file);
    build(db, (id) => [id, STAMP, STAMP, OWNER, 'org1']);
    db.close();
    return file;
}

function deps(/** @type {Record<string, unknown>} */ overrides = {}) {
    return {
        client,
        log: () => {},
        openSqlite: (/** @type {string} */ file) => new (require('better-sqlite3'))(file, { readonly: true, fileMustExist: true }),
        sleep: async () => {},
        streamBlob: async () => null,
        ...overrides,
    };
}

test.before(async () => {
    try { require('better-sqlite3'); } catch { sqliteUsable = false; }
    const { newPglite } = require('../../testUtils/pgliteTemplate');
    pg = newPglite();
    await pg.exec(`
        CREATE TABLE studio_apps (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT, engine TEXT NOT NULL DEFAULT 'sqlite',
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
});

test.after(async () => { if (pg) await pg.close(); });

const BIKES = {
    tables: [{
        id: 'tbl_bikes01', key: 'bikes',
        fields: [
            { id: 'fld_brand1', key: 'brand', type: 'text' },
            { id: 'fld_size01', key: 'frame_size', type: 'number', subtype: 'integer' },
            { id: 'fld_lower1', key: 'brand_lower', name: 'Brand (lower)', type: 'computed', computed: { type: 'text', stored: true, expr: 'lower(brand)' } },
            { id: 'fld_odd001', key: 'size_code', name: 'Size code', type: 'computed', computed: { type: 'integer', stored: true, expr: 'no_such_function_in_postgres(frame_size)' } },
        ],
    }],
};

function bikesFile() {
    return sqliteFile('bikes', (db, sys) => {
        db.exec(`CREATE TABLE "bikes" (${SYS}, "brand" TEXT, "frame_size" INTEGER,
            "brand_lower" TEXT GENERATED ALWAYS AS (lower(brand)) STORED, "size_code" INTEGER GENERATED ALWAYS AS (frame_size * 2) STORED)`);
        db.prepare(`INSERT INTO "bikes" ("id","created_at","updated_at","created_by","org_id","brand","frame_size") VALUES (?,?,?,?,?,?,?)`).run(...sys('b1'), 'TORVEL', 54);
    });
}

async function addApp(/** @type {string} */ id, /** @type {string} */ file, /** @type {unknown} */ model, version = 5) {
    await pg.query(`INSERT INTO studio_apps (id, user_id, name, db_sha256, data_model_version) VALUES ($1,$2,'Bikes',$3,$4)`, [id, OWNER, sha256File(file), version]);
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1,$2,$3::jsonb,$4)`, [id, OWNER, JSON.stringify(model), version]);
}

test('a stored computed field Postgres refuses fails the move, names the field and changes nothing', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const APP = 'app-policy-0001';
    const file = bikesFile();
    await addApp(APP, file, BIKES);

    await client.query('BEGIN');
    /** @type {any} */
    let thrown = null;
    try {
        await migrateOneInTx(deps({ streamBlob: async () => file }), { id: APP, user_id: OWNER, engine: 'sqlite' });
    } catch (e) { thrown = e; }
    await client.query('ROLLBACK');

    assert.ok(thrown instanceof MoveRefusedError, `a refused move, not a plain field: ${thrown}`);
    assert.deepStrictEqual(thrown.problems.map((/** @type {any} */ p) => [p.table, p.tableId, p.field, p.fieldId, p.reasonId]),
        [['bikes', 'tbl_bikes01', 'size_code', 'fld_odd001', 'unknown_function']], 'only the field Postgres refuses is named');
    assert.match(thrown.problems[0].reason, /function this database does not have/);
    assert.match(thrown.problems[0].detail, /no_such_function_in_postgres/, 'the database wording of an expression error is kept');
    assert.match(thrown.message, /bikes\.size_code: /);

    const meta = await pg.query(`SELECT model, model_version FROM studio_app_data_meta WHERE app_id = $1`, [APP]);
    assert.strictEqual(meta.rows[0].model_version, 5, 'the model is not moved on');
    assert.deepStrictEqual(meta.rows[0].model, BIKES, 'the computed field is still computed');
    const app = await pg.query(`SELECT engine FROM studio_apps WHERE id = $1`, [APP]);
    assert.strictEqual(app.rows[0].engine, 'sqlite');
    const schema = await pg.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [`app_${APP}`]);
    assert.strictEqual(schema.rows.length, 0, 'nothing of the move stays');
});

test('every field Postgres refuses is named, across tables, in one go', async () => {
    const model = {
        tables: [
            BIKES.tables[0],
            {
                id: 'tbl_parts01', key: 'parts',
                fields: [
                    { id: 'fld_pname1', key: 'name', type: 'text' },
                    { id: 'fld_pcode1', key: 'code', type: 'computed', computed: { type: 'text', stored: true, expr: 'strftime(name)' } },
                ],
            },
        ],
    };
    await pg.exec('CREATE SCHEMA diag_many');
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = diag_many, pg_temp');
    await assert.rejects(createSchemaObjects(client, model), (/** @type {any} */ err) => {
        assert.ok(err instanceof MoveRefusedError);
        assert.deepStrictEqual(err.problems.map((/** @type {any} */ p) => `${p.table}.${p.field}`).sort(), ['bikes.size_code', 'parts.code']);
        return true;
    });
    await client.query('ROLLBACK');
});

test('a field the planner refuses (an HttpError while planning) is recorded with that field', async () => {
    // A planner that refuses whenever the field it cannot write out is still computed.
    /** @type {any} */
    const plan = (/** @type {any} */ oldModel, /** @type {any} */ newModel, /** @type {any} */ opts) => {
        const fields = newModel.tables.flatMap((/** @type {any} */ tbl) => tbl.fields);
        if (fields.some((/** @type {any} */ f) => f.id === 'fld_long01' && f.type === 'computed')) {
            throw new HttpError(400, 'computed_expr_too_long', 'The stored computed field "label" is too long for Postgres.');
        }
        return planMigration(oldModel, newModel, opts);
    };
    const model = {
        tables: [{
            id: 'tbl_frames1', key: 'frames',
            fields: [
                { id: 'fld_fname1', key: 'name', type: 'text' },
                { id: 'fld_long01', key: 'label', type: 'computed', computed: { type: 'text', stored: true, expr: 'upper(name)' } },
            ],
        }],
    };
    await pg.exec('CREATE SCHEMA diag_plan');
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = diag_plan, pg_temp');
    await assert.rejects(createSchemaObjects(client, model, { plan }), (/** @type {any} */ err) => {
        assert.ok(err instanceof MoveRefusedError);
        assert.deepStrictEqual(err.problems, [{
            table: 'frames', tableId: 'tbl_frames1', field: 'label', fieldId: 'fld_long01',
            reasonId: 'computed_expr_too_long', reason: 'The stored computed field "label" is too long for Postgres.',
        }]);
        return true;
    });
    await client.query('ROLLBACK');
});

test('a schema without computed fields to blame fails with the database error itself', async () => {
    // A statement that fails whatever the computed fields are: no field is to blame.
    const model = { tables: [{ id: 'tbl_none001', key: 'wheels', fields: [{ id: 'fld_a000001', key: 'a', type: 'text' }] }] };
    await pg.exec('CREATE SCHEMA diag_none');
    /** @type {any} */
    const failing = () => ({ statements: ['SELECT * FROM no_such_table_here'] });
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = diag_none, pg_temp');
    await assert.rejects(createSchemaObjects(client, model, { plan: failing }), (/** @type {any} */ err) => !(err instanceof MoveRefusedError) && /no_such_table_here/.test(err.message));
    await client.query('ROLLBACK');
});

test('a row the copy refuses fails the move with the table (and the column) named', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const APP = 'app-policy-0002';
    const model = { tables: [{ id: 'tbl_shops01', key: 'shops', fields: [{ id: 'fld_scode1', key: 'code', type: 'text', unique: true }] }] };
    const file = sqliteFile('shops', (db, sys) => {
        db.exec(`CREATE TABLE "shops" (${SYS}, "code" TEXT)`);
        const ins = db.prepare(`INSERT INTO "shops" VALUES (?,?,?,?,?,?)`);
        ins.run(...sys('s1'), 'VANTRO-1');
        ins.run(...sys('s2'), 'VANTRO-1');
    });
    await addApp(APP, file, model, 2);
    await client.query('BEGIN');
    await assert.rejects(migrateOneInTx(deps({ streamBlob: async () => file }), { id: APP, user_id: OWNER, engine: 'sqlite' }), (/** @type {any} */ err) => {
        assert.ok(err instanceof MoveRefusedError);
        assert.match(err.message, /row s2 of table "shops" was refused by Postgres \(SQLSTATE 23505/, 'the message stays what it was');
        assert.deepStrictEqual(err.problems.map((/** @type {any} */ p) => [p.table, p.reasonId]), [['shops', 'duplicate_values']]);
        assert.ok(!JSON.stringify(err.problems).includes('VANTRO-1'), 'no row value in a problem');
        return true;
    });
    await client.query('ROLLBACK');
});

test('a row a stored computed field refuses (a division by zero SQLite stored as empty) names that field', async (t) => {
    if (!sqliteUsable) { t.skip('better-sqlite3 native binding unavailable'); return; }
    const APP = 'app-policy-0003';
    const model = { tables: [{ id: 'tbl_t000001', key: 't', fields: [
        { id: 'fld_a00001', key: 'a', type: 'number' }, { id: 'fld_b00001', key: 'b', type: 'number' },
        { id: 'fld_r00001', key: 'ratio', type: 'computed', computed: { type: 'number', stored: true, expr: 'a / b' } },
    ] }] };
    const file = sqliteFile('ratio', (db, sys) => {
        db.exec(`CREATE TABLE "t" (${SYS}, "a" REAL, "b" REAL, "ratio" REAL GENERATED ALWAYS AS (a / b) STORED)`);
        const ins = db.prepare(`INSERT INTO "t" ("id","created_at","updated_at","created_by","org_id","a","b") VALUES (?,?,?,?,?,?,?)`);
        ins.run(...sys('r1'), 4, 2);
        ins.run(...sys('r2'), 1, 0);
    });
    await addApp(APP, file, model, 2);
    await client.query('BEGIN');
    await assert.rejects(migrateOneInTx(deps({ streamBlob: async () => file }), { id: APP, user_id: OWNER, engine: 'sqlite' }), (/** @type {any} */ err) => {
        assert.ok(err instanceof MoveRefusedError);
        assert.deepStrictEqual(err.problems.map((/** @type {any} */ p) => [p.table, p.field, p.fieldId, p.reasonId]), [['t', 'ratio', 'fld_r00001', 'division_by_zero']]);
        // The expression is named as what fails, not a value the column cannot store.
        assert.match(err.problems[0].reason, /^The expression of t\.ratio fails for row r2: division by zero\./);
        return true;
    });
    await client.query('ROLLBACK');
});
