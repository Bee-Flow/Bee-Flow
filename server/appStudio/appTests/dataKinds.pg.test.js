'use strict';

/**
 * The test kinds of the data side (load, recipe, measure), end to end on a real Postgres (PGlite behind
 * db.js, the per-app Postgres engine), through the real runner (appTests/runTests.mts) and the real
 * stores, in the app's test copy:
 *
 *   - a load test with one wrong row ends with rejected = 1 and a table without that row; no source
 *     is contacted, nothing outside the copy changes, and the load tables of the copy are gone again;
 *   - a recipe test gives the recipe's rows for the rows it is given, a sum per group, and fails when
 *     the rows are not those expected (a count that is off, as a join that doubles rows gives);
 *   - a measure test gives the number worked out by hand, per persona, and a measure hidden from a
 *     persona stays hidden;
 *   - with the warehouse off the load and recipe kinds are refused with the warehouse's own sentence;
 *   - a test over raw rows is the owner's: another editor does not write, list, read or run it;
 *   - a test that could not run (no test copy, a recipe step that cannot run) is infra, never green;
 *   - the caps on the rows a test holds are env values (0 = no cap);
 *   - the escape matrix of the kinds: each sample is a valid test that really runs, and no table of
 *     the core database, no row of the app and no table of the app's schema changes.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appTests/dataKinds.pg.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';
process.env.STUDIO_WH_ENABLED = '1';

const { test, before, after } = require('node:test');
const { historyRows, checkHistory } = require('../../testUtils/studioRoundWrites');
const assert = require('node:assert/strict');

const { close } = require('../../testUtils/pglitePool').usePglitePool();

const OWNER = 'u-data-owner';
const BUILDER = 'u-data-builder';
const ORG = 'org-data';

const RAW = {
    id: 'tbl_raw001', key: 'sales_raw', name: 'Sales (raw)', layer: 'raw', subjectFields: ['email'],
    access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fld_a0e001', key: 'ext_id', name: 'External id', type: 'text' },
        { id: 'fld_a0e002', key: 'region', name: 'Region', type: 'text' },
        { id: 'fld_a0e003', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_a0e004', key: 'email', name: 'E-mail', type: 'text' },
    ],
};
const SOURCE = { id: 'conn_5a1e50', name: 'Sales', kind: 'rest', url: 'https://source.example.test/sales', load: { target: RAW.id, strategy: 'full', key: ['ext_id'] } };
const SALES = {
    id: 'tbl_mod001', key: 'sales', name: 'Sales', layer: 'model',
    access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: RAW.id }, { filter: { match: 'all', filters: [{ field: 'amount', op: 'gt', value: 0 }] } }, { derive: { double_amount: 'amount * 2' } }], refresh: 'manual' },
    checks: [{ kind: 'row_count', min: 1, severity: 'block', name: 'Not empty' }],
    fields: [
        { id: 'fld_b0e001', key: 'ext_id', type: 'text' }, { id: 'fld_b0e002', key: 'region', type: 'text' },
        { id: 'fld_b0e003', key: 'amount', type: 'number' }, { id: 'fld_b0e004', key: 'double_amount', type: 'number' },
    ],
};
const REGIONS = {
    id: 'tbl_raw002', key: 'regions_raw', name: 'Regions (raw)', layer: 'raw',
    access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fld_a0f001', key: 'region', name: 'Region', type: 'text' },
        { id: 'fld_a0f002', key: 'manager', name: 'Manager', type: 'text' },
    ],
};
const modelTable = (n, key, name, steps, fields) => ({
    id: `tbl_mod00${n}`, key, name, layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps, refresh: 'manual' },
    fields: fields.map(([k, type], i) => ({ id: `fld_f${n}e00${i}`, key: k, type })),
});
const JOINED = modelTable(3, 'sales_joined', 'Sales joined', [{ from: RAW.id }, { join: { table: REGIONS.id, on: [['region', 'region']], cardinality: 'n:1', fields: ['manager'] } }],
    [['ext_id', 'text'], ['region', 'text'], ['amount', 'number'], ['manager', 'text']]);
const BY_REGION = modelTable(4, 'sales_by_region', 'Sales by region', [{ from: RAW.id }, { group: { by: ['region'], aggregates: { total: 'sum(amount)' } } }], [['region', 'text'], ['total', 'number']]);
const LATEST = modelTable(5, 'sales_latest', 'Sales latest', [{ from: RAW.id }, { dedupe: { by: ['ext_id'], latest: 'amount' } }], [['ext_id', 'text'], ['region', 'text'], ['amount', 'number']]);
const BIG = modelTable(6, 'big_regions', 'Big regions', [{ from: BY_REGION.id }, { filter: { match: 'all', filters: [{ field: 'total', op: 'gt', value: 15 }] } }], [['region', 'text'], ['total', 'number']]);
const READ_ALL = { read: 'all', create: true, update: 'all', delete: 'all' };
const ORDERS = {
    id: 'tbl_ord001', key: 'orders', name: 'Orders',
    fields: [
        { id: 'fld_c0e001', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_c0e002', key: 'status', name: 'Status', type: 'text' },
    ],
    access: { default: 'none', roles: { manager: READ_ALL, clerk: READ_ALL } },
};
const STAFF = {
    id: 'tbl_stf001', key: 'staff', name: 'Staff',
    fields: [{ id: 'fld_d0e001', key: 'name', type: 'text' }, { id: 'fld_d0e002', key: 'salary', type: 'number', access: { read: ['manager'] } }],
    access: { default: 'none', roles: { manager: READ_ALL, clerk: READ_ALL } },
};
const MEASURES = [
    { id: 'msr_000001', key: 'revenue', name: 'Revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' } },
    { id: 'msr_000002', key: 'paid_revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, where: [{ field: 'status', op: 'eq', value: 'paid' }] },
    { id: 'msr_000003', key: 'salary_total', name: 'Salaries', table: 'staff', agg: { fn: 'sum', field: 'salary' } },
];
const MODEL = {
    modelVersion: 2, tables: [RAW, REGIONS, SALES, JOINED, BY_REGION, LATEST, BIG, ORDERS, STAFF], connectors: [SOURCE], measures: MEASURES,
    roles: [{ key: 'manager', name: 'Manager' }, { key: 'clerk', name: 'Clerk' }], roleMapping: { default: 'app', byGroup: {} },
};
const DEF = { schemaVersion: 3, meta: {}, theme: {}, homeScreenId: 's1', screens: [{ id: 's1', name: 'Home', sections: [{ id: 'sec1', children: [] }] }], actions: {} };

let appStore;
let dataStore;
let dbStore;
let runner;
let twinMod;
let appId;
const db = () => require('../../db');

const save = (body, user = OWNER, deps = runner.defaultTestDeps()) => runner.upsertTest({ appId, ...body }, user, deps, 'person');
const run = (only, user = OWNER, deps = runner.defaultTestDeps()) => runner.runTests({ appId, only }, user, deps);

/** A saved test and its report in one go. */
async function runOne(body, user = OWNER, deps = runner.defaultTestDeps()) {
    const saved = await save(body, user, deps);
    assert.ok(saved.ok, JSON.stringify(saved));
    const out = await run([saved.test.id], user, deps);
    return out.tests[0];
}

before(async () => {
    for (const store of ['userStore', 'configStore', 'studioAppStore', 'studioAppDataStore']) await require(`../../stores/${store}`).initDB();
    appStore = require('../../stores/studioAppStore');
    dataStore = require('../../stores/studioAppDataStore');
    dbStore = require('../../stores/studioAppDbStore');
    runner = require('./runTests.mts');
    twinMod = require('../goLive/twin.mts');
    const app = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Data app' });
    appId = app.id;
    assert.ok((await appStore.saveDefinition(appId, OWNER, DEF))?.ok, 'definition saved');
    const saved = await dataStore.saveDataModel(appId, OWNER, MODEL);
    assert.ok(saved.ok, JSON.stringify(saved));
    const { compileInsert } = require('../queryCompiler');
    await dbStore.batch(OWNER, appId, [
        compileInsert(ORDERS, { amount: 7, status: 'paid' }, { createdBy: OWNER, orgId: ORG, id: 'real_order' }),
        compileInsert(STAFF, { name: 'Real person', salary: 1 }, { createdBy: OWNER, orgId: ORG, id: 'real_staff' }),
    ]);
    const fixtures = twinMod.fixtureStore();
    await fixtures.putPart(appId, { setKey: 'default', part: 'rows', tableId: 'tbl_ord001' }, [
        { $key: 'o1', amount: 100, status: 'paid' }, { $key: 'o2', amount: 50, status: 'open' }, { $key: 'o3', amount: 25, status: 'paid' },
    ], OWNER);
    await fixtures.putPart(appId, { setKey: 'default', part: 'rows', tableId: 'tbl_stf001' }, [{ $key: 's1', name: 'Seed person', salary: 4000 }, { $key: 's2', name: 'Other', salary: 3000 }], OWNER);
    await fixtures.putPart(appId, { setKey: 'default', part: 'personas', tableId: '' }, [
        { key: 'boss', role: 'manager' }, { key: 'clerk', role: 'clerk' },
    ], OWNER);
}, { timeout: 180_000 });
after(close);

// ── load ────────────────────────────────────────────────────────────────────

const SOURCE_ROWS = [
    { ext_id: 'a1', region: 'North', amount: '10', email: 'a@example.test' },
    { ext_id: 'a2', region: 'South', amount: 'not a number', email: 'b@example.test' },
    { ext_id: 'a3', region: 'North', amount: '5.5', email: 'c@example.test' },
];

test('a load test with one wrong row ends with rejected = 1 and no half-written table', async () => {
    const report = await runOne({
        kind: 'load', target: { source: 'conn_5a1e50' }, name: 'one wrong row',
        spec: {
            input: SOURCE_ROWS,
            expect: {
                inserted: 2, rejected: 1,
                rows: { rows: [{ _key: 'a1', amount: 10 }, { _key: 'a3', amount: 5.5 }] },
                rejects: { rows: [{ rowKey: 'a2', field: 'amount' }] },
            },
        },
    });
    assert.equal(report.status, 'passed', JSON.stringify(report));
    // The rows of the wrong source row are not in the table: the whole row is a reject, never half of it.
    const wrong = await runOne({
        kind: 'load', target: { source: 'conn_5a1e50' }, name: 'the wrong row is not in the table',
        spec: { input: SOURCE_ROWS, expect: { rows: { rows: [{ _key: 'a1' }, { _key: 'a2' }, { _key: 'a3' }] } } },
    });
    assert.equal(wrong.status, 'failed');
    assert.match(JSON.stringify(wrong.failures), /table\.rows/);
});

test('a load test fails on counts that are off, and shows the person columns of its failures as hidden', async () => {
    const report = await runOne({
        kind: 'load', target: { source: 'conn_5a1e50' }, name: 'counts off',
        spec: { input: SOURCE_ROWS, expect: { rejected: 0, rows: { rows: [{ _key: 'a1', email: 'x@example.test' }], columns: ['email'] } } },
    });
    assert.equal(report.status, 'failed');
    const text = JSON.stringify(report.failures);
    assert.match(text, /load\.rejected/);
    assert.doesNotMatch(text, /example\.test/, 'a column that names a person is never shown in a failure');
});

test('a load test leaves nothing behind in the copy, and runs the same twice', async () => {
    const id = (await save({ kind: 'load', target: { source: 'conn_5a1e50' }, name: 'twice', spec: { input: SOURCE_ROWS, expect: { inserted: 2, rejected: 1 } } })).test.id;
    for (let i = 0; i < 2; i += 1) assert.equal((await run([id])).tests[0].status, 'passed', `run ${i + 1}`);
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const tables = (await db().run(`SELECT c.relname AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname = $1`, [`app_${twin.twinId}`])).rows.map((r) => r.name);
    assert.deepEqual(tables.filter((n) => /^_bf_(load_state|rejects|suppressed|seen)/.test(n)), [], 'the load tables of the copy are dropped again');
    const raw = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT COUNT(*)::int AS n FROM "sales_raw"')).rows[0].n;
    assert.equal(raw, 0, 'the copy\'s raw table is put back');
});

// ── recipe ──────────────────────────────────────────────────────────────────

const GIVEN = { sales_raw: [
    { ext_id: 'r1', region: 'North', amount: 10 }, { ext_id: 'r2', region: 'North', amount: 20 },
    { ext_id: 'r3', region: 'South', amount: 5 }, { ext_id: 'r4', region: 'South', amount: 0 },
] };

test('a recipe test gives the rows, the count and the sums per group of the recipe on the rows it is given', async () => {
    const report = await runOne({
        kind: 'recipe', target: { table: 'sales' }, name: 'filter and double',
        spec: {
            given: GIVEN,
            expect: {
                count: 3,
                rows: { rows: [{ ext_id: 'r1', double_amount: 20 }, { ext_id: 'r2', double_amount: 40 }, { ext_id: 'r3', double_amount: 10 }] },
                totals: [{ column: 'amount', is: 35 }, { column: 'double_amount', by: 'region', is: { North: 60, South: 10 } }],
            },
        },
    });
    assert.equal(report.status, 'passed', JSON.stringify(report));
});

test('a recipe test fails when the rows are not those expected: a count that is off, a wrong sum, a wrong row', async () => {
    const report = await runOne({
        kind: 'recipe', target: { table: 'sales' }, name: 'doubled rows',
        spec: { given: GIVEN, expect: { count: 6, totals: [{ column: 'amount', by: 'region', is: { North: 31, South: 5 } }], rows: { rows: [{ ext_id: 'r9' }] } } },
    });
    assert.equal(report.status, 'failed');
    const paths = report.failures.map((f) => f.path);
    assert.ok(paths.includes('table.count'), JSON.stringify(paths));
    assert.ok(paths.some((p) => p.startsWith('table.totals')), JSON.stringify(paths));
    assert.ok(paths.includes('table.rows[0]'), JSON.stringify(paths));
});

test('a recipe test keeps the live model table and the app\'s raw rows as they were', async () => {
    const before = (await dbStore.query(OWNER, appId, 'SELECT (SELECT COUNT(*)::int FROM "sales_raw") AS raw, (SELECT COUNT(*)::int FROM "sales") AS model')).rows[0];
    const report = await runOne({ kind: 'recipe', target: { table: 'sales' }, name: 'untouched', spec: { given: GIVEN, expect: { count: 3 } } });
    assert.equal(report.status, 'passed');
    assert.deepEqual((await dbStore.query(OWNER, appId, 'SELECT (SELECT COUNT(*)::int FROM "sales_raw") AS raw, (SELECT COUNT(*)::int FROM "sales") AS model')).rows[0], before);
});

test('rows given for a raw table the recipe does not read are an error, and a wrong value is named', async () => {
    const other = await runOne({ kind: 'recipe', target: { table: 'sales' }, name: 'unread', spec: { given: { orders: [{ amount: 1 }] }, expect: { count: 0 } } });
    assert.equal(other.status, 'error');
    assert.equal(other.code, 'given_unread');
    const bad = await runOne({ kind: 'recipe', target: { table: 'sales' }, name: 'bad value', spec: { given: { sales_raw: [{ ext_id: 'x', amount: 'many' }] }, expect: { count: 0 } } });
    assert.equal(bad.status, 'error');
    assert.equal(bad.code, 'given_invalid');
});

test('a join that doubles rows fails the recipe test with a sentence that says so; a join on unique keys passes', async () => {
    const rows = { sales_raw: [{ ext_id: 'j1', region: 'North', amount: 10 }, { ext_id: 'j2', region: 'South', amount: 5 }] };
    const ok = await runOne({
        kind: 'recipe', target: { table: 'sales_joined' }, name: 'join on unique regions',
        spec: { given: { ...rows, regions_raw: [{ region: 'North', manager: 'Ann' }, { region: 'South', manager: 'Bob' }] }, expect: { count: 2, rows: { rows: [{ ext_id: 'j1', manager: 'Ann' }, { ext_id: 'j2', manager: 'Bob' }] } } },
    });
    assert.equal(ok.status, 'passed', JSON.stringify(ok));
    const doubled = await runOne({
        kind: 'recipe', target: { table: 'sales_joined' }, name: 'join that doubles',
        spec: { given: { ...rows, regions_raw: [{ region: 'North', manager: 'Ann' }, { region: 'North', manager: 'Cas' }, { region: 'South', manager: 'Bob' }] }, expect: { count: 2 } },
    });
    assert.equal(doubled.status, 'failed', JSON.stringify(doubled));
    const line = doubled.failures.find((f) => f.path === 'table.guard');
    assert.ok(line, JSON.stringify(doubled.failures));
    assert.match(line.reason, /repeat|more than one/i);
});

test('a group and a dedupe recipe test: expected rows and sums', async () => {
    const given = { sales_raw: [
        { ext_id: 'g1', region: 'North', amount: 10 }, { ext_id: 'g2', region: 'North', amount: 20 }, { ext_id: 'g3', region: 'South', amount: 5 },
        { ext_id: 'g3', region: 'South', amount: 7 },
    ] };
    const group = await runOne({
        kind: 'recipe', target: { table: 'sales_by_region' }, name: 'sums per region',
        spec: { given, expect: { count: 2, rows: { rows: [{ region: 'North', total: 30 }, { region: 'South', total: 12 }] }, totals: [{ column: 'total', by: 'region', is: { North: 30, South: 12 } }, { column: 'total', is: 42 }] } },
    });
    assert.equal(group.status, 'passed', JSON.stringify(group));
    const dedupe = await runOne({
        kind: 'recipe', target: { table: 'sales_latest' }, name: 'latest per number',
        spec: { given, expect: { count: 3, rows: { rows: [{ ext_id: 'g1', amount: 10 }, { ext_id: 'g2', amount: 20 }, { ext_id: 'g3', amount: 7 }] } } },
    });
    assert.equal(dedupe.status, 'passed', JSON.stringify(dedupe));
});

test('a recipe that reads a model table gets its given rows for the whole chain', async () => {
    const report = await runOne({
        kind: 'recipe', target: { table: 'big_regions' }, name: 'big regions through the chain',
        spec: { given: { sales_raw: [{ ext_id: 'c1', region: 'North', amount: 10 }, { ext_id: 'c2', region: 'North', amount: 20 }, { ext_id: 'c3', region: 'South', amount: 5 }] }, expect: { count: 1, rows: { rows: [{ region: 'North', total: 30 }] } } },
    });
    assert.equal(report.status, 'passed', JSON.stringify(report));
    // The chain's own model tables are in the copy only: the app's are as they were.
    assert.equal((await dbStore.query(OWNER, appId, 'SELECT COUNT(*)::int AS n FROM "sales_by_region"')).rows[0].n, 0);
});

// ── measure ─────────────────────────────────────────────────────────────────

test('a measure test gives the number worked out by hand, with a split and a given row', async () => {
    const plain = await runOne({ kind: 'measure', target: { measure: 'revenue' }, name: 'revenue', spec: { expect: { rows: { rows: [{ revenue: 175 }] } } } });
    assert.equal(plain.status, 'passed', JSON.stringify(plain));
    const split = await runOne({
        kind: 'measure', target: { measure: 'revenue' }, name: 'revenue by status with a given row',
        spec: {
            given: { orders: [{ amount: 25, status: 'open' }] },
            query: { by: [{ field: 'status' }] },
            expect: { rows: { rows: [{ status: 'open', revenue: 75 }, { status: 'paid', revenue: 125 }], ordered: true } },
        },
    });
    assert.equal(split.status, 'passed', JSON.stringify(split));
    const wrong = await runOne({ kind: 'measure', target: { measure: 'revenue' }, name: 'wrong number', spec: { expect: { rows: { rows: [{ revenue: 176 }] } } } });
    assert.equal(wrong.status, 'failed');
});

test('a measure hidden from a persona stays hidden in the test, and shows for the one who may', async () => {
    const hidden = await runOne({ kind: 'measure', target: { measure: 'salary_total' }, name: 'clerk', spec: { as: 'persona:clerk', expect: { hidden: ['salary_total'], rows: { rows: [] } } } });
    assert.equal(hidden.status, 'passed', JSON.stringify(hidden));
    const boss = await runOne({ kind: 'measure', target: { measure: 'salary_total' }, name: 'boss', spec: { as: 'persona:boss', expect: { rows: { rows: [{ salary_total: 7000 }] } } } });
    assert.equal(boss.status, 'passed', JSON.stringify(boss));
    const leaked = await runOne({ kind: 'measure', target: { measure: 'salary_total' }, name: 'clerk sees it', spec: { as: 'persona:clerk', expect: { rows: { rows: [{ salary_total: 7000 }] } } } });
    assert.equal(leaked.status, 'failed');
    const gone = await runOne({ kind: 'measure', target: { measure: 'revenue' }, name: 'nobody', spec: { as: 'persona:nobody', expect: { rows: { rows: [{ revenue: 1 }] } } } });
    assert.equal(gone.status, 'error');
    assert.equal(gone.code, 'stale');
});

// ── who, the warehouse, caps, erase ─────────────────────────────────────────

test('with the warehouse off the load and recipe kinds are refused with its own sentence; a measure test is not', async () => {
    process.env.STUDIO_WH_ENABLED = '0';
    try {
        for (const body of [
            { kind: 'load', target: { source: 'conn_5a1e50' }, name: 'off', spec: { input: SOURCE_ROWS, expect: { rejected: 1 } } },
            { kind: 'recipe', target: { table: 'sales' }, name: 'off', spec: { given: GIVEN, expect: { count: 3 } } },
        ]) {
            const out = await save(body);
            assert.match(String(out.error), /STUDIO_WH_ENABLED/, JSON.stringify(out));
        }
        const measure = await save({ kind: 'measure', target: { measure: 'revenue' }, name: 'works without it', spec: { expect: { rows: { rows: [{ revenue: 175 }] } } } });
        assert.ok(measure.ok, JSON.stringify(measure));
    } finally {
        process.env.STUDIO_WH_ENABLED = '1';
    }
});

test('a test over raw rows is the owner\'s: another editor does not write, list, read, confirm or run it', async () => {
    const base = runner.defaultTestDeps();
    const deps = { ...base, run: { ...base.run, canWrite: (app, userId) => app.id === appId || base.run.canWrite(app, userId) } };
    const own = await save({ kind: 'load', target: { source: 'conn_5a1e50' }, name: 'owner only', spec: { input: SOURCE_ROWS, expect: { rejected: 1 } } });
    assert.ok(own.ok);
    for (const body of [
        { kind: 'load', target: { source: 'conn_5a1e50' }, name: 'by a builder', spec: { input: SOURCE_ROWS, expect: { rejected: 1 } } },
        { kind: 'recipe', target: { table: 'sales' }, name: 'by a builder', spec: { given: GIVEN, expect: { count: 3 } } },
    ]) {
        const out = await save(body, BUILDER, deps);
        assert.equal(out.code, 'owner_only', JSON.stringify(out));
    }
    const listed = await runner.listTests({ appId }, BUILDER, deps);
    assert.ok(!listed.tests.some((t) => t.kind === 'load' || t.kind === 'recipe'), 'the builder\'s list holds no test over raw rows');
    assert.deepEqual(listed.data.sources, []);
    assert.deepEqual(listed.data.recipes, []);
    assert.ok(listed.data.measures.length > 0, 'measures are listed for every editor');
    assert.equal((await runner.readTest(appId, own.test.id, BUILDER, deps)).code, 'owner_only');
    assert.equal((await runner.confirmTest(appId, own.test.id, 'guards the load', BUILDER, deps)).code, 'owner_only');
    assert.equal((await runner.removeTest(appId, own.test.id, BUILDER, deps)).code, 'owner_only');
    const out = await runner.runTests({ appId, only: [own.test.id] }, BUILDER, deps);
    assert.equal(out.tests[0].status, 'not_run');
    assert.match(out.tests[0].error, /only the owner/);
    // A builder runs a measure test: it holds no raw row.
    const measure = await save({ kind: 'measure', target: { measure: 'revenue' }, name: 'by a builder', spec: { expect: { rows: { rows: [{ revenue: 175 }] } } } }, BUILDER, deps);
    assert.ok(measure.ok, JSON.stringify(measure));
    assert.equal((await runner.runTests({ appId, only: [measure.test.id] }, BUILDER, deps)).tests[0].status, 'passed');
});

test('without a test copy a data test is infra, not green', async () => {
    const deps = { ...runner.defaultTestDeps(), twin: undefined };
    const saved = await save({ kind: 'measure', target: { measure: 'revenue' }, name: 'no copy', spec: { expect: { rows: { rows: [{ revenue: 175 }] } } } });
    const out = await run([saved.test.id], OWNER, deps);
    assert.equal(out.tests[0].status, 'infra', JSON.stringify(out.tests[0]));
    assert.match(out.tests[0].error, /test copy/);
    assert.notEqual(out.verdict, 'passed');
});

test('the rows a test holds are capped by env values, and 0 is no cap', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => ({ ext_id: `c${i}`, region: 'X', amount: i + 1 }));
    process.env.STUDIO_APP_DATA_TEST_ROWS = '2';
    try {
        const out = await save({ kind: 'load', target: { source: 'conn_5a1e50' }, name: 'too many', spec: { input: rows, expect: { inserted: 3 } } });
        assert.match(String(out.error), /at most 2/);
        const given = await save({ kind: 'recipe', target: { table: 'sales' }, name: 'too many', spec: { given: { sales_raw: rows }, expect: { count: 3 } } });
        assert.match(String(given.error), /at most 2/);
        process.env.STUDIO_APP_DATA_TEST_ROWS = '0';
        assert.ok((await save({ kind: 'load', target: { source: 'conn_5a1e50' }, name: 'too many', spec: { input: rows, expect: { inserted: 3 } } })).ok);
    } finally {
        Reflect.deleteProperty(process.env, 'STUDIO_APP_DATA_TEST_ROWS');
    }
    process.env.STUDIO_APP_DATA_TEST_EXPECT_ROWS = '1';
    try {
        const out = await save({ kind: 'recipe', target: { table: 'sales' }, name: 'expects many', spec: { given: GIVEN, expect: { rows: { rows: [{ ext_id: 'r1' }, { ext_id: 'r2' }] } } } });
        assert.match(String(out.error), /at most 1/);
    } finally {
        Reflect.deleteProperty(process.env, 'STUDIO_APP_DATA_TEST_EXPECT_ROWS');
    }
});

test('the erase of a person reaches the rows a data test holds', async () => {
    const { scrub } = require('../goLive/testErase.mts');
    const saved = await save({ kind: 'load', target: { source: 'conn_5a1e50' }, name: 'holds a person', spec: { input: [{ ext_id: 'p1', region: 'N', amount: 1, email: 'erase.me@example.test' }], expect: { rows: { rows: [{ _key: 'p1', email: 'erase.me@example.test' }] } } } });
    assert.ok(saved.ok, JSON.stringify(saved));
    const read = await runner.readTest(appId, saved.test.id, OWNER);
    const clean = scrub(read.test.spec, 'Erase.Me@example.test');
    assert.doesNotMatch(JSON.stringify(clean), /erase\.me/i);
    assert.match(JSON.stringify(clean), /\[erased\]/);
});

test('the list says how many measures, recipes and sources have a confirmed test', async () => {
    const before = (await runner.listTests({ appId }, OWNER)).coverage.data;
    assert.deepEqual([before.measures.total, before.recipes.total, before.sources.total], [3, 5, 1]);
    const saved = await save({
        kind: 'measure', target: { measure: 'paid_revenue' }, name: 'paid by hand', intent: 'The paid revenue is the sum of the paid orders', confirm: true,
        spec: { expect: { rows: { rows: [{ paid_revenue: 125 }] } } },
    });
    assert.ok(saved.ok, JSON.stringify(saved));
    const after = (await runner.listTests({ appId }, OWNER)).coverage.data;
    assert.equal(after.measures.covered, before.measures.covered + 1);
    assert.ok(after.measures.uncovered.length < before.measures.uncovered.length + 1 && !after.measures.uncovered.includes('paid_revenue'));
    assert.equal((await runOne({ kind: 'measure', target: { measure: 'paid_revenue' }, name: 'paid by hand', spec: { expect: { rows: { rows: [{ paid_revenue: 125 }] } } } })).status, 'passed');
});

test('the checks of a model table are a line of their own in a round and never change its verdict', async () => {
    const saved = await save({ kind: 'measure', target: { measure: 'revenue' }, name: 'beside a red check', spec: { expect: { rows: { rows: [{ revenue: 175 }] } } } });
    const out = await run([saved.test.id]);
    assert.equal(out.verdict, 'passed', 'the check of the empty live table has not run: it changes nothing');
    assert.deepEqual(out.checks.map((l) => [l.name, l.status, l.checks]), [['sales', 'never_run', 1]]);
    assert.deepEqual((await runner.listTests({ appId }, OWNER)).checks.map((l) => l.name), ['sales']);
});

// ── the escape matrix of the kinds ──────────────────────────────────────────

/** One valid test per data kind: what it must say, and what the copy must show afterwards. */
const SAMPLES = {
    load: { target: { source: 'conn_5a1e50' }, spec: { input: SOURCE_ROWS, expect: { inserted: 2, rejected: 1, rows: { rows: [{ _key: 'a1' }, { _key: 'a3' }] } } } },
    recipe: { target: { table: 'sales' }, spec: { given: GIVEN, expect: { count: 3, totals: [{ column: 'amount', is: 35 }] } } },
    measure: { target: { measure: 'revenue' }, spec: { given: { orders: [{ amount: 1, status: 'open' }] }, expect: { rows: { rows: [{ revenue: 176 }] } } } },
};

async function outsideState() {
    const { rows: tables } = await db().run(`SELECT c.relname AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname = current_schema() ORDER BY c.relname`);
    const counts = {};
    for (const { name } of tables) counts[name] = (await db().run(`SELECT COUNT(*)::int AS n FROM "${name.replace(/"/g, '""')}"`)).rows[0].n;
    const appSchema = (await db().run(`SELECT c.relname AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname = $1 ORDER BY 1`, [`app_${appId}`])).rows.map((r) => r.name);
    return {
        history: await historyRows(db()),
        counts, appSchema,
        appRows: (await dbStore.query(OWNER, appId, 'SELECT (SELECT COUNT(*)::int FROM "orders") AS orders, (SELECT COUNT(*)::int FROM "staff") AS staff, (SELECT COUNT(*)::int FROM "sales_raw") AS raw, (SELECT COUNT(*)::int FROM "sales") AS model')).rows,
        app: (await db().run('SELECT definition_version, is_published, organization_id FROM studio_apps WHERE id = $1', [appId])).rows,
    };
}

const WRITTEN_BY_A_ROUND = new Set(['studio_app_test_runs', 'access_audit_log', 'studio_app_action_runs', 'studio_app_action_run_steps']);

test('escape matrix: every data kind has a sample that runs, and nothing outside the copy changes', async () => {
    const net = require('node:net');
    const dns = require('node:dns');
    const { TEST_KINDS } = require('./kinds.mts');
    const names = ['load', 'recipe', 'measure'];
    assert.deepEqual(names.filter((k) => !TEST_KINDS[k]), [], 'every data kind is registered');
    assert.deepEqual(names.filter((k) => !SAMPLES[k]), [], 'A data test kind is not in the escape matrix: add a sample for it to SAMPLES.');
    const deps = runner.defaultTestDeps();
    const ids = [];
    for (const kind of names) {
        const saved = await save({ kind, name: `${kind} sample`, ...SAMPLES[kind] }, OWNER, deps);
        assert.ok(saved.ok, `${kind}: ${JSON.stringify(saved)}`);
        ids.push(saved.test.id);
    }
    // The copy is made before the count is taken: making it is not a test leaving something behind.
    await run([ids[0]]);
    const before = await outsideState();
    const seen = [];
    const connect = net.Socket.prototype.connect;
    const lookup = dns.lookup;
    const fetch = globalThis.fetch;
    net.Socket.prototype.connect = function spy(...args) { seen.push(`socket ${JSON.stringify(args[0])?.slice(0, 80)}`); return connect.apply(this, args); };
    dns.lookup = function spy(host, ...rest) { seen.push(`dns ${host}`); return lookup.call(this, host, ...rest); };
    globalThis.fetch = async (url, ...rest) => { seen.push(`fetch ${String(url).slice(0, 80)}`); return fetch(url, ...rest); };
    let out;
    try {
        out = await run(ids);
    } finally {
        net.Socket.prototype.connect = connect;
        dns.lookup = lookup;
        globalThis.fetch = fetch;
    }
    assert.deepEqual(seen, [], 'no socket, no DNS question and no fetch: no source is contacted');
    assert.deepEqual(out.tests.map((t) => `${t.kind}: ${t.status} ${JSON.stringify(t.failures ?? []).slice(0, 200)} ${t.error ?? ''}`).sort(), names.map((k) => `${k}: passed [] `).sort());
    const after = await outsideState();
    checkHistory(before, after, appId, out.tests);
    const names2 = new Set([...Object.keys(before.counts), ...Object.keys(after.counts)]);
    const changed = [...names2].filter((t) => before.counts[t] !== after.counts[t] && !WRITTEN_BY_A_ROUND.has(t)).map((t) => `${t}: ${before.counts[t]} -> ${after.counts[t]}`);
    assert.deepEqual(changed, [], 'no table of the core database gained or lost a row, for any app');
    assert.deepEqual({ appRows: after.appRows, app: after.app, appSchema: after.appSchema }, { appRows: before.appRows, app: before.app, appSchema: before.appSchema }, 'the app\'s own rows, row and schema are as they were');
    // The copy holds its seed and nothing else: no row of a sample, no load table.
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const copy = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT (SELECT COUNT(*)::int FROM "orders") AS orders, (SELECT COUNT(*)::int FROM "sales_raw") AS raw, (SELECT COUNT(*)::int FROM "sales") AS model')).rows[0];
    assert.deepEqual(copy, { orders: 3, raw: 0, model: 0 });
    const hidden = (await db().run(`SELECT c.relname AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname = $1 AND c.relname LIKE '\\_bf\\_%' AND c.relname NOT LIKE '\\_bf\\_seed\\_%'`, [`app_${twin.twinId}`])).rows;
    assert.deepEqual(hidden, [], 'the copy has no table of a load left in it');
});
