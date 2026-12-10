/**
 * A schema whose stored computed fields are still generated columns is brought
 * to trigger-kept plain columns before the first plan that runs on it: the
 * caller hands applyMigration a step (`beforePlan`) made from the model the
 * schema holds (core/dataEngine/storedComputedConvert.mts convertBeforePlan).
 * The step reads the schema's `computed_mode` mark and, without it, converts
 * every table of that model first, in the plan's transaction. A schema that
 * carries the mark is not looked at again. Real Postgres through PGlite and the
 * per-app engine.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/lib/pgAppEngine.convertBeforePlan.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { usePgAppEngine } = require('../../testUtils/pgAppEngine.testkit');
const { planMigration } = require('../../core/dataEngine/dataModel/migrationPlan');
const { convertBeforePlan } = require('../../core/dataEngine/storedComputedConvert.mts');

const PG = { dialect: 'pg' };
const plain = (key, type = 'text') => ({ id: `fld_${key.replace(/_/g, '')}0`, key, name: key, type });
const stored = (key, expr) => ({ id: `fld_${key.replace(/_/g, '')}0`, key, name: key, type: 'computed', computed: { expr, stored: true } });
const table = (id, key, fields) => ({ id, key, name: key, fields });
const model = (catalogue, parts) => ({ modelVersion: 1, tables: [table('tbl_bikes01', 'catalogue', catalogue), table('tbl_parts01', 'parts', parts)] });

const PLAIN = model([plain('sku'), plain('brand')], [plain('name')]);
const CURRENT = model([plain('sku'), plain('brand'), stored('brand_norm', 'upper(brand)')], [plain('name'), stored('name_norm', 'upper(name)')]);
/** A change that leaves every stored computed field alone: one plain field more on the catalogue. */
const NEXT = model([...CURRENT.tables[0].fields, plain('note')], CURRENT.tables[1].fields);

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-before-plan';
let appSeq = 0;

/** A fresh app whose two tables compute through generated columns made by hand, with a row each. */
async function openGenerated() {
    const appId = `bp${++appSeq}`;
    const schema = `"app_${appId}"`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const apply = (planned, opts = {}) => pgApp.engine.applyMigration(OWNER, appId, planned.statements, { probes: planned.probes, ...opts });
    const all = async (sql) => (await pgApp.engine.query(OWNER, appId, sql)).rows;
    const exec = (sql) => pgApp.engine.exec(OWNER, appId, sql, []);
    await apply(planMigration({ tables: [] }, PLAIN, PG));
    await pgApp.rawQuery(`ALTER TABLE ${schema}."catalogue" ADD COLUMN "brand_norm" TEXT GENERATED ALWAYS AS (upper("brand")) STORED`);
    await pgApp.rawQuery(`ALTER TABLE ${schema}."parts" ADD COLUMN "name_norm" TEXT GENERATED ALWAYS AS (upper("name")) STORED`);
    await exec(`INSERT INTO catalogue (id, sku, brand) VALUES ('r1', 'B100', 'torvel')`);
    await exec(`INSERT INTO parts (id, name) VALUES ('p1', 'saddle')`);
    return {
        schema, apply, all, exec,
        generated: async () => (await all(
            `SELECT c.relname || '.' || a.attname AS col FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
              WHERE c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema())
                AND a.attgenerated = 's' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1`,
        )).map((r) => r.col),
        mode: async () => ((await all(`SELECT to_regclass('"_meta"') AS t`))[0].t
            ? (await all(`SELECT value FROM "_meta" WHERE key = 'computed_mode'`)).map((r) => r.value) : []),
        triggers: async () => (await all(
            `SELECT c.relname AS t FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid
              WHERE NOT g.tgisinternal AND c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema()) ORDER BY 1`,
        )).map((r) => r.t),
    };
}

test('the first plan on a schema converts every table of the model it holds, also the ones the plan leaves alone', async () => {
    const db = await openGenerated();
    const planned = planMigration(CURRENT, NEXT, PG);
    assert.ok(!planned.statements.some((s) => s.includes('parts')), 'the plan itself is about the catalogue only');
    await db.apply(planned, { beforePlan: convertBeforePlan(CURRENT) });

    assert.deepEqual(await db.generated(), []);
    assert.deepEqual(await db.triggers(), ['catalogue', 'parts']);
    assert.deepEqual(await db.mode(), ['trigger']);
    // The values the generated columns held are kept, and new rows are computed by the triggers.
    await db.exec(`INSERT INTO parts (id, name) VALUES ('p2', 'pedal')`);
    await db.exec(`INSERT INTO catalogue (id, sku, brand, note) VALUES ('r2', 'B101', 'vantro', 'n')`);
    assert.deepEqual((await db.all('SELECT name_norm FROM parts ORDER BY id')).map((r) => r.name_norm), ['SADDLE', 'PEDAL']);
    assert.deepEqual((await db.all('SELECT brand_norm FROM catalogue ORDER BY id')).map((r) => r.brand_norm), ['TORVEL', 'VANTRO']);
});

test('a schema that carries the mark is not converted again; a caller that hands no model converts nothing', async () => {
    const db = await openGenerated();
    await db.apply(planMigration(CURRENT, NEXT, PG));
    assert.deepEqual(await db.generated(), ['catalogue.brand_norm', 'parts.name_norm'], 'no model handed in: the tables stay as they are');

    await db.apply({ statements: [], probes: [] }, { beforePlan: convertBeforePlan(NEXT), targetVersion: 2 });
    assert.deepEqual([await db.generated(), await db.mode()], [[], ['trigger']], 'a plan without statements that stamps a version converts too');

    // Marked: a generated column made afterwards (outside the data model) is nobody's business.
    await pgApp.rawQuery(`ALTER TABLE ${db.schema}."parts" ADD COLUMN "outside" TEXT GENERATED ALWAYS AS (lower("name")) STORED`);
    const again = model(NEXT.tables[0].fields.concat(plain('more')), NEXT.tables[1].fields);
    await db.apply(planMigration(NEXT, again, PG), { beforePlan: convertBeforePlan(NEXT) });
    assert.deepEqual(await db.generated(), ['parts.outside']);
});

test('a new schema is marked by its first plan', async () => {
    const appId = `bp${++appSeq}`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const empty = { tables: [] };
    await pgApp.engine.applyMigration(OWNER, appId, planMigration(empty, CURRENT, PG).statements, { beforePlan: convertBeforePlan(empty) });
    const rows = (await pgApp.engine.query(OWNER, appId, `SELECT value FROM "_meta" WHERE key = 'computed_mode'`)).rows;
    assert.deepEqual(rows, [{ value: 'trigger' }]);
    await pgApp.engine.exec(OWNER, appId, `INSERT INTO parts (id, name) VALUES ('p1', 'chain')`, []);
    assert.deepEqual((await pgApp.engine.query(OWNER, appId, 'SELECT name_norm FROM parts')).rows, [{ name_norm: 'CHAIN' }]);
});

test('a table that cannot be converted is left as it was, the schema is not marked, and the plan runs', async () => {
    const db = await openGenerated();
    // The model says something else about `parts` than its generated column does: a function Postgres does not have.
    const drifted = model(CURRENT.tables[0].fields, [plain('name'), stored('name_norm', "strftime('%Y', name)")]);
    const next = model([...drifted.tables[0].fields, plain('note')], drifted.tables[1].fields);
    await db.apply(planMigration(drifted, next, PG), { beforePlan: convertBeforePlan(drifted) });
    assert.deepEqual(await db.generated(), ['parts.name_norm']);
    assert.deepEqual(await db.triggers(), ['catalogue']);
    assert.deepEqual(await db.mode(), []);
    assert.deepEqual((await db.all('SELECT note FROM catalogue')).map((r) => r.note), [null], 'the plan ran');
});
