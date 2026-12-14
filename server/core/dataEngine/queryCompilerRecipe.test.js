/**
 * The recipe compiler (queryCompilerRecipe.mts): what a recipe may read and how its SQL is built,
 * with hostile names and values; the lineage per column of every step kind; and the SQL run on
 * real Postgres (PGlite) over a raw table loaded through the warehouse's own path.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test core/dataEngine/queryCompilerRecipe.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { planRecipe, compileRecipe } = require('./queryCompilerRecipe.mts');
const { stepKinds } = require('./recipeSteps/index.mts');
const { useWarehouseApp } = require('../../appStudio/warehouse/warehouseApp.testkit');
const { runLoadJob } = require('../../appStudio/warehouse/loadRun.mts');

const RAW = {
    id: 'tbl_raw001', key: 'contacts_raw', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fld_extid1', key: 'ext_id', type: 'text' },
        { id: 'fld_email1', key: 'email', type: 'text' },
        { id: 'fld_amount', key: 'amount', type: 'number' },
    ],
};
const APP_TABLE = { id: 'tbl_app001', key: 'notes', access: { default: 'app' }, fields: [{ id: 'fld_note01', key: 'body', type: 'text' }] };
const OTHER_MODEL = { id: 'tbl_mod002', key: 'other_model', layer: 'model', recipe: { steps: [{ from: RAW.id }] }, fields: [{ id: 'f1', key: 'email', type: 'text' }] };
const LINKED_RAW = { ...RAW, id: 'tbl_raw009', key: 'linked_raw', source: { kind: 'datatable', datatableId: 'x' } };

const modelTable = (steps, fields = [{ id: 'fm_email', key: 'email', type: 'text' }, { id: 'fm_amount', key: 'amount', type: 'number' }]) => ({
    id: 'tbl_mod001', key: 'contacts', layer: 'model', recipe: { steps }, fields,
});
const modelOf = (table) => ({ modelVersion: 2, tables: [RAW, APP_TABLE, OTHER_MODEL, LINKED_RAW, table] });
const OWNER_ACCESS = () => ({ where: '1=1', params: [] });

test('a recipe with only from reads the raw table as it is, without the rows the source deleted, and only the columns the table keeps', () => {
    const table = modelTable([{ from: RAW.id }]);
    const plan = planRecipe(modelOf(table), table);
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(plan.output.map((c) => [c.key, c.type, c.how, c.reads]), [
        ['email', 'text', 'pass', [{ table: RAW.id, field: 'email' }]],
        ['amount', 'number', 'pass', [{ table: RAW.id, field: 'amount' }]],
    ]);
    assert.equal(plan.shape.rowPreserving, true);
    const out = compileRecipe(modelOf(table), table, { access: OWNER_ACCESS });
    assert.equal(out.sql, 'WITH "s0" AS (SELECT "id", "created_at", "updated_at", CAST(NULL AS text) AS "created_by", "email", "amount" FROM "contacts_raw" WHERE "_bf_deleted_at" IS NULL AND (1=1)) '
        + 'SELECT "id", "created_at", "updated_at", "created_by", CAST("email" AS TEXT) AS "email", CAST("amount" AS NUMERIC) AS "amount" FROM "s0"');
    assert.deepEqual(out.params, []);
});

test('a recipe reads only tables of its own model: never itself, a linked table, another app or a system table', () => {
    for (const ref of [APP_TABLE.id, APP_TABLE.key, OTHER_MODEL.id]) {
        const table = modelTable([{ from: ref }], [{ id: 'fm_email', key: 'email', type: 'text' }]);
        const fields = ref === OTHER_MODEL.id ? [{ key: 'email', type: 'text' }] : [{ key: 'body', type: 'text' }];
        const t = { ...table, fields };
        assert.deepEqual(planRecipe(modelOf(t), t).errors, [], `${ref} is a table of this app a recipe reads`);
    }
    const onApp = modelTable([{ from: APP_TABLE.id }], [{ key: 'body', type: 'text' }]);
    const appRead = compileRecipe(modelOf(onApp), onApp, { access: OWNER_ACCESS });
    assert.match(appRead.sql, /SELECT "id", "created_at", "updated_at", "created_by", "body" FROM "notes" WHERE \(1=1\)/, 'an app table keeps the creator of its rows, and has no tombstones');
    for (const ref of ['tbl_mod001', 'contacts', LINKED_RAW.id, 'app_other.contacts_raw', 'pg_class', 'pg_catalog.pg_authid', 'information_schema.tables', '"contacts_raw"', 'contacts_raw; DROP TABLE x', '', null, 42]) {
        const table = modelTable([{ from: ref }]);
        const plan = planRecipe(modelOf(table), table);
        assert.ok(plan.errors.length, `refused: ${JSON.stringify(ref)}`);
        assert.throws(() => compileRecipe(modelOf(table), table, { access: OWNER_ACCESS }));
    }
});

test('the access predicate of every table read is in the statement, with its values bound', () => {
    const table = modelTable([{ from: RAW.key }]);
    const out = compileRecipe(modelOf(table), table, { access: () => ({ where: '"created_by" = ?', params: ["u1' OR 1=1 --"] }) });
    assert.match(out.sql, /WHERE "_bf_deleted_at" IS NULL AND \("created_by" = \?\)/);
    assert.deepEqual(out.params, ["u1' OR 1=1 --"]);
});

test('hostile values in a filter and a derive are bound, never written into the SQL', () => {
    const evil = "x'); DROP TABLE contacts_raw; --";
    const table = modelTable([
        { from: RAW.id },
        { filter: { filters: [{ field: 'email', op: 'eq', value: evil }] } },
        { derive: { label: `coalesce(email, '${evil.replace(/'/g, '')}')`, double: 'amount * 2' } },
    ], [{ id: 'f1', key: 'label', type: 'text' }, { id: 'f2', key: 'double', type: 'number' }]);
    const plan = planRecipe(modelOf(table), table);
    assert.deepEqual(plan.errors, []);
    const out = compileRecipe(modelOf(table), table, { access: OWNER_ACCESS });
    assert.ok(!out.sql.includes('DROP'), out.sql);
    assert.ok(out.params.includes(evil));
    assert.deepEqual(plan.output.find((c) => c.key === 'label').reads, [{ table: RAW.id, field: 'email' }]);
    assert.deepEqual(plan.shape.rowReads, [{ table: RAW.id, field: 'email' }], 'the filter decides which rows exist');
});

test('hostile names are refused: a derived column, a filter field, an expression name, a function', () => {
    const cases = [
        [{ derive: { 'x" FROM pg_authid --': 'amount' } }, /not a column name/],
        [{ derive: { _bf_key: 'amount' } }, /not a column name/],
        [{ derive: { id: 'amount' } }, /not a column name/],
        [{ derive: { email: 'amount' } }, /already a column/],
        [{ derive: { y: 'pg_sleep(10)' } }, /pg_sleep/],
        [{ derive: { y: 'secret' } }, /not a column at this step/],
        [{ derive: { y: 'contacts_raw.amount' } }, /./],
        [{ derive: { y: 'reverse(email)' } }, /reverse/],
        [{ derive: { y: "split_part(email, '@', 0)" } }, /whole number from 1/],
        [{ derive: { y: 'left(email, email)' } }, /as its length/],
        [{ derive: { y: "date_trunc('millennium', email)" } }, /date_trunc/],
        [{ filter: { filters: [{ field: '"email"; --', op: 'eq', value: 1 }] } }, /./],
        [{ filter: { filters: [{ field: '_bf_key', op: 'eq', value: 1 }] } }, /./],
        [{ filter: { filters: [] } }, /at least one/],
        [{ from: RAW.id }, /first step/],
        [{ filter: {}, derive: {} }, /one step/],
        [{ sql: 'SELECT 1' }, /one step/],
    ];
    for (const [step, msg] of cases) {
        const table = modelTable([{ from: RAW.id }, step], [{ id: 'f1', key: 'email', type: 'text' }]);
        const plan = planRecipe(modelOf(table), table);
        assert.ok(plan.errors.length, `refused: ${JSON.stringify(step)}`);
        assert.match(plan.errors.join(' '), msg, JSON.stringify(step));
    }
});

test('the declared fields must be columns of the recipe with a type that fits', () => {
    const table = modelTable([{ from: RAW.id }], [{ id: 'f1', key: 'nope', type: 'text' }, { id: 'f2', key: 'email', type: 'number' }]);
    const plan = planRecipe(modelOf(table), table);
    assert.match(plan.errors.join(' '), /"nope" is no column/);
    assert.match(plan.errors.join(' '), /"email" is number, its recipe column is text/);
});

test('every step kind has a check, a lineage and SQL', () => {
    assert.deepEqual(stepKinds().map((k) => k.kind), ['from', 'join', 'filter', 'derive', 'group', 'union', 'dedupe', 'keep', 'rename', 'retype', 'unpivot', 'pivot', 'conditional', 'sort', 'entity', 'window', 'picture']);
    const RAW2 = { ...RAW, id: 'tbl_raw002', key: 'orders_raw', fields: [{ id: 'o1', key: 'customer', type: 'text' }, { id: 'o2', key: 'total', type: 'number' }] };
    const model = (t) => ({ ...modelOf(t), tables: [...modelOf(t).tables, RAW2] });
    const lineageOf = (steps, fields) => { const t = modelTable(steps, fields); return planRecipe(model(t), t); };
    const joined = lineageOf([{ from: RAW.id }, { join: { table: RAW2.id, on: [['ext_id', 'customer']], cardinality: 'n:1' } }], [{ id: 'f', key: 'total', type: 'number' }]);
    assert.deepEqual(joined.errors, []);
    assert.deepEqual(joined.output[0].reads, [{ table: RAW2.id, field: 'total' }]);
    assert.deepEqual(joined.shape.rowReads, [{ table: RAW.id, field: 'ext_id' }, { table: RAW2.id, field: 'customer' }]);
    const grouped = lineageOf([{ from: RAW.id }, { group: { by: ['email'], aggregates: { total: 'sum(amount)', n: 'count()' } } }], [{ id: 'a', key: 'email', type: 'text' }, { id: 'b', key: 'total', type: 'number' }]);
    assert.deepEqual(grouped.output.map((c) => [c.key, c.how, c.reads.map((r) => r.field), c.agg]), [['email', 'group_key', ['email'], undefined], ['total', 'aggregate', ['amount'], 'sum']]);
    assert.equal(grouped.shape.rowPreserving, false);
    assert.deepEqual(grouped.errors, []);
    const deduped = lineageOf([{ from: RAW.id }, { dedupe: { by: ['email'], latest: 'amount' } }], [{ id: 'a', key: 'email', type: 'text' }]);
    assert.deepEqual(deduped.shape.rowReads.map((r) => r.field), ['email', 'amount']);
    const unioned = lineageOf([{ from: RAW.id }, { union: { table: RAW.id } }], [{ id: 'a', key: 'email', type: 'text' }]);
    assert.equal(unioned.shape.rowPreserving, false);
    assert.match(lineageOf([{ from: RAW.id }, { group: { by: ['email'], aggregates: { t: 'sum(amount); DROP' } } }], []).errors.join(' '), /must be one of/);
});

test('the step limit is an env value (STUDIO_QUERY_MAX_STEPS)', () => {
    const table = modelTable([{ from: RAW.id }, ...Array.from({ length: 4 }, (_x, i) => ({ derive: { [`c${i}`]: 'amount' } }))], [{ id: 'f', key: 'email', type: 'text' }]);
    process.env.STUDIO_QUERY_MAX_STEPS = '3';
    try {
        assert.match(planRecipe(modelOf(table), table).errors.join(' '), /allows 3 \(STUDIO_QUERY_MAX_STEPS\)/);
    } finally { delete process.env.STUDIO_QUERY_MAX_STEPS; }
    assert.deepEqual(planRecipe(modelOf(table), table).errors, []);
});

test('a text function cannot make a text without end: lpad takes a written length up to STUDIO_QUERY_MAX_TEXT, concat is cut there', () => {
    const plan = (expr) => { const t = modelTable([{ from: RAW.id }, { derive: { y: expr } }], [{ id: 'f', key: 'y', type: 'text' }]); return planRecipe(modelOf(t), t); };
    for (const expr of ['lpad(email, 100000000)', 'lpad(email, amount)', 'lpad(email, 2.5)', 'lpad(email, -1)', "lpad(email, 10001, '0')"]) {
        assert.match(plan(expr).errors.join(' '), /lpad\(\) takes a whole number from 0 to 10000/, expr);
    }
    assert.deepEqual(plan("lpad(email, 8, '0')").errors, []);
    process.env.STUDIO_QUERY_MAX_TEXT = '5';
    try {
        assert.match(plan('lpad(email, 8)').errors.join(' '), /from 0 to 5/);
        const t = modelTable([{ from: RAW.id }, { derive: { y: 'concat(email, email)' } }], [{ id: 'f', key: 'y', type: 'text' }]);
        assert.match(compileRecipe(modelOf(t), t, { access: OWNER_ACCESS }).sql, /left\(concat\(CAST\("email" AS text\), CAST\("email" AS text\)\), 5\)/);
    } finally { delete process.env.STUDIO_QUERY_MAX_TEXT; }
});

const wh = useWarehouseApp(test);

test('on Postgres: from, filter and derive with date parts give the rows, in the app schema, with the hostile value as a value', async () => {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 5)));
    const table = modelTable([
        { from: RAW.id },
        { filter: { match: 'any', filters: [{ field: 'amount', op: 'gte', value: 3 }, { field: 'email', op: 'eq', value: "' OR 1=1 --" }] } },
        { derive: { doubled: 'amount * 2', yr: "year(make_date(2026, 3, 1))", start: "date_trunc('month', make_date(2026, 3, 9))" } },
    ], [{ id: 'f1', key: 'email', type: 'text' }, { id: 'f2', key: 'doubled', type: 'number' }, { id: 'f3', key: 'yr', type: 'number' }, { id: 'f4', key: 'start', type: 'datetime' }]);
    const model = { ...wh.model, tables: [...wh.model.tables, table] };
    assert.deepEqual(planRecipe(model, table).errors, []);
    const out = compileRecipe(model, table, { access: OWNER_ACCESS });
    const rows = await wh.transaction(wh.app, (run) => run(`${out.sql} ORDER BY "email"`, out.params).then((r) => r.rows));
    assert.deepEqual(rows.map((r) => [r.email, Number(r.doubled), Number(r.yr)]), [['p3@example.test', 6, 2026], ['p4@example.test', 8, 2026]]);
    assert.ok(rows.every((r) => /^rw_/.test(r.id)), 'the raw row ids are kept');
    assert.equal(new Date(rows[0].start).getUTCMonth() === 2 || new Date(rows[0].start).getUTCMonth() === 1, true);
});

test('the text functions run on Postgres as the dialect says: pieces, positions, capitals, padding, joins', async () => {
    const table = modelTable([
        { from: RAW.id },
        { filter: { filters: [{ field: 'amount', op: 'eq', value: 3 }] } },
        { derive: {
            domain: "split_part(email, '@', 2)", at: "strpos(email, '@')", first2: 'left(email, 2)', last4: 'right(email, 4)',
            padded: "lpad(ext_id, 8, '0')", cap: "initcap('ann de vries')", glued: "concat(upper(left(email, 1)), '-', length(ext_id))", trimmed: "trim('  x ')",
        } },
    ], ['email', 'domain', 'at', 'first2', 'last4', 'padded', 'cap', 'glued', 'trimmed'].map((key, i) => ({ id: `ft${i}`, key, type: key === 'at' ? 'number' : 'text' })));
    const model = { ...wh.model, tables: [...wh.model.tables, table] };
    assert.deepEqual(planRecipe(model, table).errors, []);
    const out = compileRecipe(model, table, { access: OWNER_ACCESS });
    const rows = await wh.transaction(wh.app, (run) => run(out.sql, out.params).then((r) => r.rows));
    assert.equal(rows.length, 1);
    const r = rows[0];
    assert.deepEqual([r.domain, Number(r.at), r.first2, r.last4, r.cap, r.trimmed], ['example.test', 3, 'p3', 'test', 'Ann De Vries', 'x']);
    assert.match(r.padded, /^0+k?\d*/);
    assert.equal(r.padded.length, 8);
    assert.equal(r.glued, `P-${String(r.padded.replace(/^0+/, '')).length}`);
});
