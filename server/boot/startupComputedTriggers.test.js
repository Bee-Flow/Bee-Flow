/**
 * The start-up pass that brings Postgres schemas whose stored computed fields are still generated
 * columns to plain columns kept by a trigger (boot/startupComputedTriggers.mts).
 *
 * The database is a real Postgres (PGlite) with the two model tables the pass reads; the advisory
 * lock, the log and the wait for the stores are seams.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test boot/startupComputedTriggers.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { newPglite } = require('../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../testUtils/pglitePool');
const { lockPool, recordingLog } = require('../testUtils/bootPass.testkit');
const { schemaNameFor } = require('../stores/datatableDbStore');
const { convertGeneratedColumns, startComputedTriggerConversion, LOCK_NAME } = require('./startupComputedTriggers.mts');
const { STARTUP_PHASES } = require('./startupTasks');

/** @type {import('@electric-sql/pglite').PGlite} */
let pg;
/** @type {(sql: string, params?: unknown[]) => Promise<{ rows: any[] }>} */
let q;
/** Every statement the pass sent, for the two tests that look at them. @type {string[]} */
let sent = [];

test.before(async () => {
    pg = newPglite();
    const raw = pgliteQuery(pg);
    q = (sql, params) => { sent.push(sql); return raw(sql, params); };
    await pg.exec(`
        CREATE TABLE studio_app_data_meta (app_id TEXT PRIMARY KEY, model JSONB NOT NULL DEFAULT '{}'::jsonb);
        CREATE TABLE datatable_models (scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, model JSONB NOT NULL DEFAULT '{}'::jsonb,
                                       PRIMARY KEY (scope_kind, scope_id));`);
});
test.after(async () => { if (pg) await pg.close(); });

function harness({ free = true } = {}) {
    const pool = lockPool({ held: free ? 0 : Infinity });
    const log = recordingLog();
    const db = {
        getAll: async (/** @type {string} */ sql, /** @type {unknown[]} */ params) => (await q(sql, params)).rows,
        getClient: async () => ({ query: q, release: () => {} }),
    };
    return { pool, log, deps: { db, pool, log, ready: async () => {} } };
}

const field = (/** @type {string} */ key, /** @type {object} */ extra = {}) => ({ id: `fld_${key.replace(/_/g, '')}0`, key, name: key, type: 'text', ...extra });
const computed = (/** @type {string} */ key, /** @type {string} */ expr) => field(key, { type: 'computed', computed: { expr, stored: true } });
/** A model with one table `parts`: a name, and its upper-case form as a stored computed field. */
const modelOf = (/** @type {string} */ expr = 'upper(name)') => ({
    modelVersion: 1,
    tables: [{ id: 'tbl_parts01', key: 'parts', name: 'Parts', fields: [field('name'), computed('name_norm', expr)] }],
});

/** A schema with the table `parts` in the form an older server made it: `name_norm` is a generated column. */
async function generatedSchema(/** @type {string} */ schema) {
    await pg.exec(`
        CREATE SCHEMA "${schema}";
        CREATE TABLE "${schema}"."parts" ("id" TEXT PRIMARY KEY, "name" TEXT, "name_norm" TEXT GENERATED ALWAYS AS (upper("name")) STORED);
        INSERT INTO "${schema}"."parts" ("id", "name") VALUES ('p1', 'saddle');`);
}

const generatedIn = async (/** @type {string} */ schema) => Number((await pg.query(
    `SELECT count(*) AS n FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
       JOIN pg_catalog.pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = $1 AND a.attgenerated = 's'`, [schema],
)).rows[0].n);

/** Write a row and read what the table computed for it. */
async function normOf(/** @type {string} */ schema, /** @type {string} */ id, /** @type {string} */ name) {
    await pg.query(`INSERT INTO "${schema}"."parts" ("id", "name") VALUES ($1, $2)`, [id, name]);
    return (await pg.query(`SELECT "name_norm" FROM "${schema}"."parts" WHERE "id" = $1`, [id])).rows[0].name_norm;
}

test('the pass is a boot phase', () => {
    assert.ok(STARTUP_PHASES.includes(startComputedTriggerConversion));
});

test('no schema holds a generated column: one query, no lock, no line', async () => {
    const h = harness();
    sent = [];
    assert.deepEqual(await convertGeneratedColumns(h.deps), { ran: false, summary: null });
    assert.equal(sent.length, 1);
    assert.equal(h.pool.seen.tries, 0);
    assert.deepEqual(h.log.lines, []);
});

test('the schemas of an app and of datatable scopes are converted under the lock, each in its own transaction; one line', async () => {
    const hashed = schemaNameFor('org', 'org-hashed');
    await generatedSchema('app_shop1');
    await generatedSchema(hashed);
    await generatedSchema('dtorg_org-old');
    await generatedSchema('dtorg_nobody');   // no datatable scope owns it
    await generatedSchema('warehouse');      // not a schema of App Studio tables
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, model) VALUES ('shop1', $1)`, [JSON.stringify(modelOf())]);
    await pg.query(`INSERT INTO datatable_models (scope_kind, scope_id, model) VALUES ('org', 'org-hashed', $1), ('org', 'org-old', $1)`, [JSON.stringify(modelOf())]);

    const h = harness();
    sent = [];
    const out = await convertGeneratedColumns({ ...h.deps, lockTimeoutMs: 1234 });
    assert.deepEqual(out, { ran: true, summary: { found: 3, schemas: 3, tables: 3, columns: 3, failed: [] } });
    assert.deepEqual(h.pool.seen, { tries: 1, unlocks: 1, released: 1, names: [LOCK_NAME] });
    assert.equal(sent.filter((s) => s === 'BEGIN').length, 3);
    assert.equal(sent.filter((s) => s === 'COMMIT').length, 3);
    assert.equal(sent.filter((s) => s === 'SET LOCAL lock_timeout = 1234').length, 3);
    assert.equal(sent.filter((s) => / FOR UPDATE$/.test(s)).length, 3, 'a data model save of that app or scope waits its turn');

    for (const schema of ['app_shop1', hashed, 'dtorg_org-old']) {
        assert.equal(await generatedIn(schema), 0, schema);
        assert.equal(await normOf(schema, 'p2', 'pedal'), 'PEDAL', `${schema}: the trigger computes`);
        assert.equal((await pg.query(`SELECT "name_norm" FROM "${schema}"."parts" WHERE "id" = 'p1'`)).rows[0].name_norm, 'SADDLE', 'the value it had');
        assert.equal((await pg.query(`SELECT value FROM "${schema}"."_meta" WHERE key = 'computed_mode'`)).rows[0].value, 'trigger');
    }
    assert.equal(await generatedIn('dtorg_nobody'), 1, 'a schema nobody owns is left alone');
    assert.equal(await generatedIn('warehouse'), 1, 'so is a schema that is not ours');

    assert.equal(h.log.lines.length, 1);
    assert.equal(h.log.lines[0].level, 'info');
    assert.match(h.log.lines[0].msg, /^\[StudioEngine\] the stored computed fields of 3 of 3 schemas are now kept by a trigger \(3 tables, 3 generated columns became plain columns\)$/);
});

test('the next start: only the schema nobody owns is left, so nothing is converted and nothing is said', async () => {
    const h = harness();
    const out = await convertGeneratedColumns(h.deps);
    assert.deepEqual(out, { ran: true, summary: { found: 0, schemas: 0, tables: 0, columns: 0, failed: [] } });
    assert.deepEqual(h.log.lines, []);
});

test('another replica holds the lock: this one converts nothing', async () => {
    await generatedSchema('app_shop2');
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, model) VALUES ('shop2', $1)`, [JSON.stringify(modelOf())]);
    const h = harness({ free: false });
    assert.deepEqual(await convertGeneratedColumns(h.deps), { ran: false, summary: null });
    assert.equal(await generatedIn('app_shop2'), 1);
    assert.deepEqual(h.pool.seen.unlocks, 0);
    assert.deepEqual(h.log.lines, []);
});

test('a schema Postgres refuses keeps working as it was and is named with the SQLSTATE; the others are converted', async () => {
    await generatedSchema('app_shop3');
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, model) VALUES ('shop3', $1)`, [JSON.stringify(modelOf('no_such_function(name)'))]);
    const h = harness();
    const out = await convertGeneratedColumns(h.deps);
    assert.deepEqual(out.summary, { found: 2, schemas: 1, tables: 1, columns: 1, failed: [{ schema: 'app_shop3', why: 'parts 42883' }] });
    assert.equal(await generatedIn('app_shop2'), 0);
    assert.equal(await generatedIn('app_shop3'), 1);
    assert.equal(await normOf('app_shop3', 'p2', 'pedal'), 'PEDAL', 'the generated column still computes');
    assert.equal(h.log.lines.length, 1);
    assert.equal(h.log.lines[0].level, 'error');
    assert.match(h.log.lines[0].msg, /1 of 2 schemas .*; 1 could not be converted, keep working as they are and are tried again at the next start: app_shop3 \(parts 42883\)$/);
    assert.ok(!h.log.lines[0].msg.includes('saddle'), 'no value of a row in the log');
});

test('a schema whose transaction fails is rolled back and named; the pass goes on', async () => {
    await generatedSchema('app_shop4');
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, model) VALUES ('shop4', $1)`, [JSON.stringify(modelOf())]);
    const h = harness();
    const failing = {
        ...h.deps.db,
        getClient: async () => ({
            query: async (/** @type {string} */ sql, /** @type {unknown[]} */ params) => {
                if (sql.startsWith('SET LOCAL search_path = "app_shop3"')) throw Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
                return q(sql, params);
            },
            release: () => {},
        }),
    };
    const out = await convertGeneratedColumns({ ...h.deps, db: failing });
    assert.deepEqual(out.summary, { found: 2, schemas: 1, tables: 1, columns: 1, failed: [{ schema: 'app_shop3', why: '55P03' }] });
    assert.equal(await generatedIn('app_shop4'), 0);
    assert.equal(await normOf('app_shop4', 'p2', 'pedal'), 'PEDAL');
});

test('the phase does not wait for the pass, and a pass that cannot run is one error line', async () => {
    const h = harness();
    let asked = false;
    startComputedTriggerConversion({ ...h.deps, ready: async () => { asked = true; throw new Error('the database is not there'); } });
    assert.equal(asked, false, 'nothing ran in the tick of the phase');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    assert.equal(asked, true);
    assert.deepEqual(h.log.lines, [{ level: 'error', msg: '[StudioEngine] the conversion of stored computed fields to triggers did not run: the database is not there' }]);
});

test('a table held past the lock time-out stops the schema at once: the tables converted before it are released, the rest is not tried', async () => {
    const tables = ['pa', 'pb', 'pc'];
    await pg.exec(`CREATE SCHEMA "app_shop5";${tables.map((k) => `
        CREATE TABLE "app_shop5"."${k}" ("id" TEXT PRIMARY KEY, "name" TEXT, "name_norm" TEXT GENERATED ALWAYS AS (upper("name")) STORED);`).join('')}`);
    const model = { modelVersion: 1, tables: tables.map((k) => ({ id: `tbl_${k}0001`, key: k, name: k, fields: [field('name'), computed('name_norm', 'upper(name)')] })) };
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, model) VALUES ('shop5', $1)`, [JSON.stringify(model)]);
    const h = harness();
    /** @type {string[]} */
    const seen = [];
    let inShop5 = false;
    const busy = {
        ...h.deps.db,
        getClient: async () => ({
            query: async (/** @type {string} */ sql, /** @type {unknown[]} */ params) => {
                if (sql.startsWith('SET LOCAL search_path')) inShop5 = sql.includes('"app_shop5"');
                if (inShop5) seen.push(sql);
                if (inShop5 && sql.includes('"pb"')) throw Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
                return q(sql, params);
            },
            release: () => {},
        }),
    };
    const out = await convertGeneratedColumns({ ...h.deps, db: busy });
    assert.ok(out.summary.failed.some((f) => f.schema === 'app_shop5' && f.why === 'pb 55P03'), JSON.stringify(out.summary));
    assert.ok(!seen.some((sql) => sql.includes('"pc"')), 'the table after the busy one is not tried');
    assert.equal(seen.at(-1), 'ROLLBACK', 'the schema transaction ends at once, so the converted table is not held');
    assert.equal(await generatedIn('app_shop5'), 3, 'nothing of the schema stays converted; the next start tries again');
});
