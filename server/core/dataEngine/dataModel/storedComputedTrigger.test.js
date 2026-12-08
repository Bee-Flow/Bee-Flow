/**
 * The statements of ./storedComputedTrigger.mts: the function and trigger names, how the columns
 * of an expression are written, the lines of the function body, the dollar-quote tag, and when a
 * changed table needs its function made again. The statements that depend on how Postgres reads
 * them are run on a real one (PGlite).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/dataModel/storedComputedTrigger.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb } = require('../../../testUtils/pgliteDb');
const { ddlForTable, pgType } = require('./ddl');
const { planMigration } = require('./migrationPlan');
const {
    triggerName, triggerFunction, createTriggerSql, dropTriggerSql, dropFunctionSql, probeSql, backfillSql,
    storedComputedTriggerDdl, storedFieldsInOrder, needsNewFunction, prepareColumnsSql,
} = require('./storedComputedTrigger.mts');

const plain = (key, type = 'text', extra = {}) => ({ id: `fld_${key}`, key, name: key, type, ...extra });
const stored = (key, expr, type) => ({ id: `fld_${key}`, key, name: key, type: 'computed', computed: { expr, stored: true, ...(type ? { type } : {}) } });
const table = (fields, over = {}) => ({ id: 'tbl_bikes01', key: 'catalogue', name: 'Catalogue', fields, ...over });

const { pg } = pgliteDb();
after(async () => { await pg.close(); });

test('the function and the trigger are named after the table id; an id that is no plain identifier is hashed', () => {
    assert.equal(triggerName('tbl_bikes01'), '_sc_tbl_bikes01');
    const odd = triggerName('Table "one"; DROP');
    assert.match(odd, /^_sc_[0-9a-f]{40}$/);
    assert.equal(triggerName('Table "one"; DROP'), odd, 'the same id gives the same name');
    assert.match(triggerName('t'.repeat(80)), /^_sc_[0-9a-f]{40}$/, 'a name Postgres would cut is hashed instead');
    assert.equal(triggerName('t'.repeat(59)).length, 63);
    const t = table([plain('brand'), stored('brand_norm', 'upper(brand)')], { key: 'price "list"' });
    assert.equal(createTriggerSql(t), 'CREATE OR REPLACE TRIGGER "_sc_tbl_bikes01" BEFORE INSERT OR UPDATE ON "price ""list""" FOR EACH ROW EXECUTE FUNCTION "_sc_tbl_bikes01"()');
    assert.equal(dropTriggerSql('tbl_bikes01', 'catalogue'), 'DROP TRIGGER IF EXISTS "_sc_tbl_bikes01" ON "catalogue"');
    assert.equal(dropFunctionSql('tbl_bikes01'), 'DROP FUNCTION IF EXISTS "_sc_tbl_bikes01"()');
    assert.equal(backfillSql('catalogue'), 'UPDATE "catalogue" SET "id" = "id"');
});

test('a table without stored computed fields has no function; read-time computed fields are not assigned', () => {
    const t = table([plain('brand'), { id: 'fld_live', key: 'live', type: 'computed', computed: { expr: 'upper(brand)' } }]);
    assert.equal(triggerFunction(t), null);
    assert.deepEqual(storedComputedTriggerDdl(t), []);
    assert.deepEqual(storedFieldsInOrder(null), []);
});

test('columns become NEW."column": bare names in lower case, quoted names as written; strings, functions and types stay', () => {
    const t = table([
        plain('brand'), plain('date', 'date'), plain('text'), plain('qty', 'number'),
        stored('a', `upper(Brand) || 'brand' || "brand"`),
        stored('b', `CAST(qty AS text) || text || date(date)`),
        stored('c', 'created_by || id'),
        stored('d', 'unknown_name || brand'),
    ]);
    const fn = triggerFunction(t);
    assert.ok(fn.sql.includes(`NEW."a" := CAST((upper(NEW."brand") || 'brand' || NEW."brand") AS TEXT);`), fn.sql);
    assert.ok(fn.sql.includes(`NEW."b" := CAST((CAST(NEW."qty" AS text) || NEW."text" || date(NEW."date")) AS TEXT);`), fn.sql);
    assert.ok(fn.sql.includes(`NEW."c" := CAST((NEW."created_by" || NEW."id") AS TEXT);`), 'the system columns are columns of the row');
    assert.ok(fn.sql.includes(`NEW."d" := CAST((unknown_name || NEW."brand") AS TEXT);`), 'a name that is no column is left for the check to refuse');
    assert.equal(probeSql(t, t.fields[4]), `UPDATE "catalogue" SET "a" = (upper("brand") || 'brand' || "brand") WHERE false`);
});

test('the fields are assigned in the order they read each other, and each on a line the function reports', () => {
    const t = table([
        plain('qty', 'number'),
        stored('quad', 'dbl * 2', 'number'),
        stored('label', "CASE\n  WHEN dbl > 10 THEN 'many'\n  ELSE 'few'\nEND"),
        stored('dbl', 'qty * 2', 'number'),
        stored('tail', 'label || quad'),
    ]);
    const fn = triggerFunction(t);
    assert.deepEqual(fn.lines, [
        { fieldId: 'fld_dbl', fieldKey: 'dbl', line: 2 },
        { fieldId: 'fld_quad', fieldKey: 'quad', line: 3 },
        { fieldId: 'fld_label', fieldKey: 'label', line: 4 },
        // The expression of label takes four lines.
        { fieldId: 'fld_tail', fieldKey: 'tail', line: 8 },
    ]);
    const body = fn.sql.slice(fn.sql.indexOf('$sc$') + 4, fn.sql.lastIndexOf('$sc$')).split('\n');
    assert.equal(body[0], 'BEGIN');
    for (const l of fn.lines) assert.ok(body[l.line - 1].startsWith(`NEW."${l.fieldKey}" := `), `line ${l.line}: ${body[l.line - 1]}`);
    assert.deepEqual(body.slice(-2), ['RETURN NEW;', 'END']);
});

test('the dollar-quote tag is one the body does not contain', async () => {
    const t = table([plain('brand'), stored('odd', "brand || '$sc$ and $sc1$'")], { id: 'tbl_tag01', key: 'tagged' });
    const fn = triggerFunction(t);
    assert.ok(fn.sql.includes(' AS $sc2$BEGIN\n'), fn.sql);
    assert.ok(fn.sql.endsWith('END$sc2$'));
    await pg.exec(ddlForTable(t, { dialect: 'pg' }));
    await pg.query(`INSERT INTO tagged (id, brand) VALUES ('r1', 'torvel')`);
    assert.equal((await pg.query('SELECT odd FROM tagged')).rows[0].odd, 'torvel$sc$ and $sc1$');
});

test('Postgres: a column keyed like a keyword, a mixed-case name and a system column compute; the settings of the session do not reach the value', async () => {
    const t = table([
        plain('user'), plain('order', 'number'), plain('seen', 'datetime'),
        stored('who', "upper(User) || '-' || \"order\""),
        stored('day', "to_char(seen, 'YYYY-MM-DD HH24:MI') || ' ' || CAST(seen AS TEXT)"),
        stored('made', "'by ' || coalesce(created_by, 'nobody')"),
    ], { id: 'tbl_kw01', key: 'keyworded' });
    await pg.exec(ddlForTable(t, { dialect: 'pg' }));
    await pg.exec(`SET TIME ZONE 'America/New_York'; SET DateStyle = 'German, DMY'`);
    try {
        await pg.query(`INSERT INTO keyworded (id, "user", "order", seen, created_by) VALUES ('r1', 'merlok', 7, '2026-03-01T23:30:00Z', 'u1')`);
    } finally {
        await pg.exec(`SET TIME ZONE 'UTC'; SET DateStyle = 'ISO, MDY'`);
    }
    const row = (await pg.query('SELECT who, day, made FROM keyworded')).rows[0];
    assert.deepEqual(row, { who: 'MERLOK-7', day: '2026-03-01 23:30 2026-03-01 23:30:00+00', made: 'by u1' });
    // Nothing of the app's schema can stand in for a built-in function: the function sees pg_catalog only.
    await pg.exec(`CREATE FUNCTION public.upper(text) RETURNS text LANGUAGE sql AS $f$ SELECT 'shadowed'::text $f$`);
    await pg.query(`UPDATE keyworded SET "order" = 8`);
    assert.equal((await pg.query('SELECT who FROM keyworded')).rows[0].who, 'MERLOK-8');
    await pg.exec('DROP FUNCTION public.upper(text)');
});

test('the function is made again for a changed rule and for a column that is gone, renamed or retyped; not for one that is only added', () => {
    const base = [plain('brand'), plain('qty', 'number'), stored('brand_norm', 'upper(brand)')];
    const before = table(base);
    const same = (fields) => needsNewFunction(before, table(fields), pgType);
    assert.equal(same(base), false);
    assert.equal(same([...base, plain('note')]), false, 'an added column nothing reads');
    assert.equal(same([...base, { id: 'fld_live', key: 'live', type: 'computed', computed: { expr: 'upper(brand)' } }]), false, 'a field without a column');
    assert.equal(same([plain('brand'), plain('qty', 'number'), stored('brand_norm', 'lower(brand)')]), true, 'a changed rule');
    assert.equal(same([...base, stored('label', "brand_norm || '!'")]), true, 'a new stored computed field');
    assert.equal(same([plain('brand'), stored('brand_norm', 'upper(brand)')]), true, 'a column that is gone, read or not');
    assert.equal(same([plain('brand'), { ...plain('qty', 'number'), key: 'amount' }, stored('brand_norm', 'upper(brand)')]), true, 'a renamed column');
    assert.equal(same([plain('brand'), plain('qty', 'text'), stored('brand_norm', 'upper(brand)')]), true, 'a column of another type');
    assert.equal(needsNewFunction(before, null, pgType), true);
    assert.equal(needsNewFunction(table([plain('brand')]), table([plain('qty')]), pgType), true, 'the planner asks only for tables that have, or had, a stored computed field');

    // The planner: a plan that only adds a column nothing reads leaves the function and the trigger alone.
    const model = (fields) => ({ modelVersion: 1, tables: [table(fields)] });
    assert.deepEqual(
        planMigration(model(base), model([...base, plain('note')]), { dialect: 'pg' }).statements,
        ['ALTER TABLE "catalogue" ADD COLUMN IF NOT EXISTS "note" TEXT'],
    );
});

test('the columns are prepared from the catalogue: nothing to do on a table that is right, or that is not there', async () => {
    const t = table([plain('brand'), stored('brand_norm', 'upper(brand)')], { id: 'tbl_prep01', key: 'prepared' });
    const sql = prepareColumnsSql('prepared', storedFieldsInOrder(t));
    await pg.exec(sql);   // no table: no error
    await pg.exec(`CREATE TABLE prepared (id TEXT PRIMARY KEY, brand TEXT, old_norm TEXT GENERATED ALWAYS AS (upper(brand)) STORED)`);
    await pg.query(`INSERT INTO prepared (id, brand) VALUES ('r1', 'vantro')`);
    await pg.exec(sql);
    const cols = (await pg.query(`SELECT attname, attgenerated FROM pg_attribute WHERE attrelid = 'prepared'::regclass AND attnum > 0 ORDER BY attnum`)).rows;
    assert.deepEqual(cols.map((c) => [c.attname, c.attgenerated]), [['id', ''], ['brand', ''], ['old_norm', ''], ['brand_norm', '']]);
    assert.deepEqual((await pg.query('SELECT old_norm, brand_norm FROM prepared')).rows[0], { old_norm: 'VANTRO', brand_norm: null });
    await pg.exec(sql);   // again: nothing differs
});

test('a text that holds a query, or that is no expression, is never written into a function; a column keyed like a query word is a column', () => {
    const refused = (e) => e.status === 400 && e.code === 'computed_expr_not_row_local' && /"leak"/.test(e.message);
    const texts = [
        '(SELECT 1)', 'brand || (select brand from catalogue)', '(VALUES (1))', '(TABLE catalogue)',
        "brand); DELETE FROM catalogue; --", 'brand /* x */', 'catalogue.brand', "brand || 'open",
        // Written inside parentheses, the text may not close them itself.
        "brand), brand = ('x'", 'upper(brand',
    ];
    for (const expr of texts) {
        const t = table([plain('brand'), stored('leak', expr)]);
        assert.throws(() => triggerFunction(t), refused, expr);
        assert.throws(() => probeSql(t, t.fields[1]), refused, expr);
        assert.throws(() => ddlForTable(t, { dialect: 'pg' }), refused, expr);
        assert.throws(() => planMigration({ tables: [] }, { modelVersion: 1, tables: [t] }, { dialect: 'pg' }), refused, expr);
    }
    const t = table([plain('select'), plain('values'), stored('both', "select || '/' || \"values\" || 'select'")]);
    assert.ok(triggerFunction(t).sql.includes(`NEW."both" := CAST((NEW."select" || '/' || NEW."values" || 'select') AS TEXT);`));
    // In the position of a call the word is no column, whatever the table has.
    assert.throws(() => triggerFunction(table([plain('values'), stored('leak', '(values (1))')])), refused);
});

test('a table whose old expression cannot be written is repaired by the save that changes it', () => {
    const model = (expr) => ({ modelVersion: 1, tables: [table([plain('brand'), stored('norm', expr)])] });
    const plan = planMigration(model('catalogue.brand'), model('upper(brand)'), { dialect: 'pg' }).statements;
    assert.equal(plan[0], 'DROP TRIGGER IF EXISTS "_sc_tbl_bikes01" ON "catalogue"');
    assert.ok(plan.some((s) => s.includes('NEW."norm" := CAST((upper(NEW."brand")) AS TEXT);')));
    assert.equal(plan.at(-1), 'UPDATE "catalogue" SET "id" = "id"');
    // And the table can be left as it is by a plan that is about another table.
    const other = { id: 'tbl_parts01', key: 'parts', name: 'Parts', fields: [plain('name')] };
    const before = model('catalogue.brand');
    assert.deepEqual(
        planMigration(before, { ...before, tables: [...before.tables, other] }, { dialect: 'pg' }).statements.filter((s) => s.includes('catalogue')),
        [],
    );
});
