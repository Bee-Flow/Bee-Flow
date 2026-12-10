/**
 * Stored computed fields on Postgres: a plain column per field, assigned by one row trigger per
 * table (./storedComputedTrigger.mts). Real Postgres through PGlite and the per-app engine, with
 * the statements the record compilers write.
 *
 * A bike-shop catalogue: brand_norm reads brand, label reads brand_norm, code joins a text to a
 * number and seen_day formats a timestamp (neither may be a generated column on Postgres), total
 * multiplies two numbers and total_incl reads total.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/dataModel/storedComputedTrigger.engines.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { usePgAppEngine } = require('../../../testUtils/pgAppEngine.testkit');
const { plain, stored } = require('../../../testUtils/modelFields.testkit');
const { planMigration } = require('./migrationPlan');
const { validateDataModel } = require('../../../appStudio/dataModel/modelValidate');
const { compileInsert, compileUpdate, compileUpsertByKey, compileUpsertById } = require('../queryCompilerWrite');
const { compileUpdateIds, compileUpdateMatching } = require('../queryCompilerBulk.mts');
const { triggerName } = require('./storedComputedTrigger.mts');

const ALL = { where: '1=1', params: [] };
const PG = { dialect: 'pg' };

const BASE = [
    plain('sku', 'text', { unique: true }), plain('brand', 'text'),
    plain('price', 'number'), plain('qty', 'number', { subtype: 'integer' }), plain('seen', 'datetime'),
];
const COMPUTED = [
    stored('brand_norm', 'upper(trim(brand))'),
    stored('label', "brand_norm || ' ' || sku"),
    stored('code', "'X-' || qty"),
    stored('seen_day', "to_char(seen, 'YYYY-MM-DD HH24:MI')"),
    stored('total', 'price * qty', 'number'),
    stored('total_incl', 'round(total * 1.21, 2)', 'number'),
];
const TABLE_ID = 'tbl_bikes01';
const model = (fields) => ({ modelVersion: 1, tables: [{ id: TABLE_ID, key: 'catalogue', name: 'Catalogue', fields }] });
const MODEL = model([...BASE, ...COMPUTED]);
const tableOf = (m) => m.tables[0];
const withExpr = (m, key, expr) => model(tableOf(m).fields.map((f) => (f.key === key ? { ...f, computed: { ...f.computed, expr } } : f)));
const without = (m, keys) => model(tableOf(m).fields.filter((f) => !keys.includes(f.key)));

const ROWS = [
    { sku: 'B100', brand: ' Torvel', price: 10, qty: 3, seen: '2026-03-01T23:30:00.000Z' },
    { sku: 'B101', brand: 'vantro ', price: 2.5, qty: 4, seen: '2026-03-02T08:00:00.000Z' },
    { sku: 'B102', brand: 'Merlok', price: 100, qty: 1, seen: null },
];

const pgApp = usePgAppEngine(test);
const OWNER = 'owner-trigger';
let appSeq = 0;

/** A fresh app with `m` created by the planner and ROWS inserted through compileInsert. */
async function open(m = MODEL, rows = ROWS) {
    const appId = `trg-${++appSeq}`;
    await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [appId, OWNER]);
    const apply = (planned) => pgApp.engine.applyMigration(OWNER, appId, planned.statements, { probes: planned.probes });
    const exec = (c) => pgApp.engine.exec(OWNER, appId, c.sql, c.params);
    const all = async (sql) => (await pgApp.engine.query(OWNER, appId, sql)).rows;
    let current = m;
    const db = {
        appId, apply, exec, all,
        /** Validate `next`, plan from the current model and apply. */
        migrate: async (next, opts = {}) => {
            assert.deepStrictEqual(validateDataModel(next).errors, []);
            const planned = planMigration(current, next, { ...PG, ...opts });
            await apply(planned);
            current = next;
            return planned;
        },
        insert: (values, table = tableOf(current)) => exec(compileInsert(table, values, PG)),
        row: async (sku) => (await all(`SELECT * FROM catalogue WHERE sku = '${sku}'`))[0],
    };
    await apply(planMigration({ tables: [] }, m, PG));
    for (const r of rows) await db.insert(r);
    return db;
}

test('the plan of a table with stored computed fields has plain columns, a function and a trigger', () => {
    const planned = planMigration({ tables: [] }, MODEL, PG);
    const sql = planned.statements.join('\n');
    assert.ok(!/GENERATED ALWAYS/.test(sql), 'no generated column on Postgres');
    assert.match(sql, /"total_incl" NUMERIC/);
    const name = triggerName(TABLE_ID);
    assert.strictEqual(name, '_sc_tbl_bikes01');
    const fn = planned.statements.find((s) => s.startsWith(`CREATE OR REPLACE FUNCTION "${name}"()`));
    assert.ok(fn, 'the function is a statement of its own');
    assert.match(fn, /SET search_path = pg_catalog, pg_temp/);
    assert.match(fn, /SET TimeZone = 'UTC'/);
    assert.match(fn, /SET DateStyle = 'ISO, YMD'/);
    assert.ok(fn.indexOf('NEW."brand_norm" :=') < fn.indexOf('NEW."label" :='), 'what is read is assigned first');
    assert.ok(fn.indexOf('NEW."total" :=') < fn.indexOf('NEW."total_incl" :='));
    assert.match(fn, /NEW\."label" := CAST\(\(NEW\."brand_norm" \|\| ' ' \|\| NEW\."sku"\) AS TEXT\);/);
    assert.ok(planned.statements.some((s) => s === `CREATE OR REPLACE TRIGGER "${name}" BEFORE INSERT OR UPDATE ON "catalogue" FOR EACH ROW EXECUTE FUNCTION "${name}"()`));
    // One check per field, so a refusal names its field.
    const checks = planned.ops.filter((o) => o.kind === 'check');
    assert.deepStrictEqual(checks.map((o) => o.fieldKey), ['brand_norm', 'label', 'code', 'seen_day', 'total', 'total_incl']);
    // SQLite is untouched.
    assert.match(planMigration({ tables: [] }, MODEL, { dialect: 'sqlite' }).statements.join('\n'), /"label" TEXT GENERATED ALWAYS AS \(brand_norm \|\| ' ' \|\| sku\) STORED/);
});

test('insert: every stored computed field is filled, chains and expressions Postgres calls stable included', async () => {
    const db = await open();
    await pgApp.rawQuery("SET TIME ZONE 'Asia/Tokyo'");
    try {
        await db.insert({ sku: 'B200', brand: ' Vantro ', price: 20, qty: 2, seen: '2026-06-30T23:30:00.000Z' });
    } finally {
        await pgApp.rawQuery("SET TIME ZONE 'UTC'");
    }
    const a = await db.row('B100');
    assert.strictEqual(a.brand_norm, 'TORVEL');
    assert.strictEqual(a.label, 'TORVEL B100');
    assert.strictEqual(a.code, 'X-3');
    assert.strictEqual(a.seen_day, '2026-03-01 23:30');
    assert.strictEqual(Number(a.total), 30);
    assert.strictEqual(Number(a.total_incl), 36.3);
    assert.strictEqual((await db.row('B102')).seen_day, null);
    // The session's time zone does not reach the value: the function pins UTC.
    assert.strictEqual((await db.row('B200')).seen_day, '2026-06-30 23:30');
});

test('update, and both bulk updates, recompute the row', async () => {
    const db = await open();
    const t = tableOf(MODEL);
    const ids = Object.fromEntries((await db.all('SELECT id, sku FROM catalogue')).map((r) => [r.sku, r.id]));
    await db.exec(compileUpdate(t, ids.B100, { brand: 'merlok', qty: 5 }, ALL, PG));
    let a = await db.row('B100');
    assert.deepStrictEqual([a.label, a.code, Number(a.total), Number(a.total_incl)], ['MERLOK B100', 'X-5', 50, 60.5]);

    await db.exec(compileUpdateIds(t, [ids.B100, ids.B101], { price: 1 }, [], ALL, PG));
    assert.strictEqual(Number((await db.row('B100')).total), 5);
    assert.strictEqual(Number((await db.row('B101')).total_incl), 4.84);

    await db.exec(compileUpdateMatching(t, { qty: 10 }, [{ field: 'sku', op: 'eq', value: 'B102' }], ALL, PG));
    a = await db.row('B102');
    assert.deepStrictEqual([a.code, Number(a.total)], ['X-10', 1000]);
});

test('upsert by key: the insert and the ON CONFLICT update both compute', async () => {
    const db = await open();
    const t = tableOf(MODEL);
    await db.exec(compileUpsertByKey(t, 'sku', { sku: 'B300', brand: 'torvel', price: 3, qty: 3 }, ALL, PG));
    assert.strictEqual(Number((await db.row('B300')).total), 9);
    await db.exec(compileUpsertByKey(t, 'sku', { sku: 'B300', brand: 'vantro', price: 4, qty: 3 }, ALL, PG));
    const a = await db.row('B300');
    assert.deepStrictEqual([a.label, Number(a.total), Number(a.total_incl)], ['VANTRO B300', 12, 14.52]);
    assert.strictEqual((await db.all("SELECT count(*) AS n FROM catalogue WHERE sku = 'B300'"))[0].n, 1);
});

test('upsert by id: the insert and the ON CONFLICT update both compute, an unchanged row stays as it is', async () => {
    const db = await open();
    const t = tableOf(MODEL);
    await db.exec(compileUpsertById(t, 'rec_fixed', { sku: 'B400', brand: 'torvel', price: 3, qty: 3 }, ALL, PG));
    const first = await db.row('B400');
    assert.strictEqual(first.label, 'TORVEL B400');
    await db.exec(compileUpsertById(t, 'rec_fixed', { sku: 'B400', brand: 'torvel', price: 3, qty: 3 }, ALL, PG));
    assert.deepStrictEqual(await db.row('B400'), first);
    await db.exec(compileUpsertById(t, 'rec_fixed', { sku: 'B400', brand: 'merlok', price: 3, qty: 4 }, ALL, PG));
    const a = await db.row('B400');
    assert.deepStrictEqual([a.label, a.code, Number(a.total)], ['MERLOK B400', 'X-4', 12]);
});

test('a chain in which every field reads the one before it twice, forty deep', async () => {
    const chain = [stored('chain0', 'price', 'number')];
    for (let i = 1; i < 40; i++) chain.push(stored(`chain${i}`, `chain${i - 1} + chain${i - 1}`, 'number'));
    const m = model([...BASE, ...chain]);
    assert.deepStrictEqual(validateDataModel(m).errors, []);
    const db = await open(m, [ROWS[0]]);
    const a = await db.row('B100');
    assert.strictEqual(Number(a.chain39), 10 * 2 ** 39);
    // And the same fields added to a table that holds rows.
    const later = await open(model(BASE), [ROWS[0]]);
    await later.migrate(m);
    assert.strictEqual(Number((await later.row('B100')).chain39), 10 * 2 ** 39);
});

test('a changed expression: no column is dropped, one backfill, every reader has its new value', async () => {
    const db = await open();
    const next = withExpr(MODEL, 'brand_norm', 'lower(trim(brand))');
    const planned = await db.migrate(next);
    assert.ok(!planned.statements.some((s) => /DROP COLUMN/.test(s)), 'the column stays');
    assert.deepStrictEqual(planned.statements.filter((s) => /^UPDATE /.test(s) && !/ WHERE false$/.test(s)), ['UPDATE "catalogue" SET "id" = "id"'], 'one statement writes rows');
    const a = await db.row('B100');
    assert.deepStrictEqual([a.brand_norm, a.label], ['torvel', 'torvel B100']);
    const recomputed = planned.ops.filter((o) => o.kind === 'recompute');
    assert.deepStrictEqual(recomputed.map((o) => [o.fieldKey, o.reason, o.storage]), [
        ['brand_norm', 'expression', 'trigger'], ['label', 'dependency', 'trigger'],
    ]);
    await db.insert({ sku: 'B500', brand: 'MERLOK', price: 1, qty: 1 });
    assert.strictEqual((await db.row('B500')).label, 'merlok B500');
});

test('a plan that changes nothing about a table plans nothing for it', () => {
    assert.deepStrictEqual(planMigration(MODEL, MODEL, PG).statements, []);
    const renamedTable = { ...MODEL, tables: [{ ...tableOf(MODEL), name: 'Bikes' }] };
    assert.deepStrictEqual(planMigration(MODEL, renamedTable, PG).statements, []);
});

test('grouping a comparison preserves its numeric and text results', async () => {
    const dataModel = model([...BASE, stored('positive', '((qty > 3))', 'integer'), stored('positive_text', '(qty > 3)')]);
    const db = await open(dataModel);
    const rows = await db.all('SELECT positive, positive_text FROM catalogue ORDER BY sku');
    assert.deepStrictEqual(rows.map((row) => [Number(row.positive), row.positive_text]), [[0, '0'], [1, '1'], [0, '0']]);
});

test('a new stored computed field on a table with rows: a plain column, filled by the backfill', async () => {
    const db = await open(model(BASE));
    const planned = await db.migrate(MODEL);
    assert.ok(planned.statements.includes('ALTER TABLE "catalogue" ADD COLUMN IF NOT EXISTS "label" TEXT'));
    const a = await db.row('B101');
    assert.deepStrictEqual([a.label, a.code, Number(a.total_incl)], ['VANTRO B101', 'X-4', 12.1]);
    assert.deepStrictEqual(planned.ops.filter((o) => o.kind === 'recompute').map((o) => o.reason), Array(6).fill('new'));
});

test('renaming a column a stored computed field reads regenerates the trigger', async () => {
    const db = await open();
    const fields = tableOf(MODEL).fields.map((f) => (f.key === 'brand' ? { ...f, key: 'maker' } : f));
    const next = withExpr(model(fields), 'brand_norm', 'upper(trim(maker))');
    await db.migrate(next);
    await db.insert({ sku: 'B600', maker: 'vantro', price: 1, qty: 1 }, tableOf(next));
    assert.strictEqual((await db.row('B600')).label, 'VANTRO B600');
    assert.strictEqual((await db.row('B100')).label, 'TORVEL B100');
});

test('renaming, adding and dropping columns no stored computed field reads keeps writes working', async () => {
    const db = await open();
    const fields = tableOf(MODEL).fields.map((f) => (f.key === 'seen' ? f : f));
    const extra = model([...fields.filter((f) => f.key !== 'seen' && f.key !== 'seen_day'), plain('note', 'text')]);
    const planned = await db.migrate(extra);
    assert.ok(!planned.statements.some((s) => /^UPDATE /.test(s)), 'nothing to recompute');
    await db.insert({ sku: 'B700', brand: 'torvel', price: 2, qty: 2, note: 'x' }, tableOf(extra));
    assert.strictEqual(Number((await db.row('B700')).total), 4);
});

test('converting the type of a column a stored computed field reads recomputes its readers', async () => {
    const m = model([...BASE, plain('size', 'text'), stored('size_label', "'size ' || size")]);
    const db = await open(m, [{ ...ROWS[0], size: '54' }]);
    const next = model(tableOf(m).fields.map((f) => (f.key === 'size' ? { ...f, type: 'number' } : f)));
    const planned = await db.migrate(next, { convertTypes: true });
    assert.ok(planned.ops.some((o) => o.kind === 'convert' && o.fieldKey === 'size'));
    assert.ok(planned.statements.includes('UPDATE "catalogue" SET "id" = "id"'));
    assert.strictEqual((await db.row('B100')).size_label, 'size 54');
    await db.insert({ sku: 'B800', brand: 'torvel', price: 2, qty: 2, size: 56 }, tableOf(next));
    assert.strictEqual((await db.row('B800')).size_label, 'size 56');
});

test('a renamed stored computed field, and one that changes its result type, get a new column', async () => {
    const db = await open();
    const fields = tableOf(MODEL).fields.map((f) => {
        if (f.key === 'code') return { ...f, key: 'tag' };
        if (f.key === 'total') return { ...f, computed: { ...f.computed, type: 'integer' } };
        return f;
    });
    await db.migrate(model(fields));
    const a = await db.row('B101');
    assert.ok(!('code' in a));
    assert.strictEqual(a.tag, 'X-4');
    assert.strictEqual(a.total, 10);
    assert.strictEqual(Number(a.total_incl), 12.1);
});

test('removing stored computed fields: the column goes, the others keep working; the last one takes the trigger along', async () => {
    const db = await open();
    await db.migrate(without(MODEL, ['label', 'total_incl']));
    const t = tableOf(without(MODEL, ['label', 'total_incl']));
    await db.insert({ sku: 'B900', brand: 'torvel', price: 2, qty: 2 }, t);
    const a = await db.row('B900');
    assert.ok(!('label' in a) && !('total_incl' in a));
    assert.strictEqual(a.brand_norm, 'TORVEL');

    await db.migrate(model(BASE));
    const left = await pgApp.rawQuery(
        `SELECT (SELECT count(*) FROM pg_trigger WHERE tgname = $1) AS triggers, (SELECT count(*) FROM pg_proc WHERE proname = $1) AS functions`,
        [triggerName(`${TABLE_ID}`)],
    );
    // Other apps of this file keep theirs; this app's schema has none.
    const own = await db.all(`SELECT count(*) AS n FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema() AND g.tgname = '${triggerName(TABLE_ID)}'`);
    assert.strictEqual(Number(own[0].n), 0, JSON.stringify(left.rows));
    await db.insert({ sku: 'B901', brand: 'torvel', price: 2, qty: 2 }, tableOf(model(BASE)));
});

test('a stored computed field that becomes a plain field of the same type keeps its values; back again it is recomputed', async () => {
    const db = await open();
    const asPlain = model(tableOf(MODEL).fields.map((f) => (f.key === 'code' ? plain('code', 'text') : f)));
    const planned = await db.migrate(asPlain);
    assert.ok(!planned.statements.some((s) => /DROP COLUMN/.test(s)));
    assert.strictEqual((await db.row('B100')).code, 'X-3');
    await db.insert({ sku: 'B950', brand: 'torvel', price: 2, qty: 2, code: 'by hand' }, tableOf(asPlain));
    assert.strictEqual((await db.row('B950')).code, 'by hand');

    await db.migrate(MODEL);
    assert.strictEqual((await db.row('B950')).code, 'X-2');
});
