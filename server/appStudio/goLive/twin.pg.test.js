'use strict';

/**
 * The test twin of an app, end to end on a real Postgres (PGlite behind the real db.js, the per-app
 * Postgres engine), through the real test runner (appTests/runTests.mts) and the real stores:
 *
 *   - a test that writes, writes the twin: the app's own rows stay as they were, and after the
 *     test every table of the twin is its seed again (also after a delete, and with a computed
 *     column the database keeps);
 *   - the twin is in no list of apps, and a twin is never made of a twin;
 *   - a persona with a role is a member of the twin, a persona by group gets the role the mapping
 *     gives it, and a persona whose role may not run an action gets a run that stops;
 *   - a record trigger of the draft counts as fired; the outbox stays empty;
 *   - a relative date in the test data, and in an expectation, still holds a month later;
 *   - the suite twice, in either order, gives the same result;
 *   - a builder who is not the owner runs the tests, and the run acts as nobody of them.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/twin.pg.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { close } = usePglitePool();

const OWNER = 'u-twin-owner';
const BUILDER = 'u-twin-builder';
const ORG = 'org-twin';
const lit = (value) => ({ kind: 'static', value });

const ORDERS = {
    id: 'tbl_orders', key: 'orders', name: 'Orders',
    fields: [
        { id: 'fld_customer', key: 'customer', name: 'Customer', type: 'text' },
        { id: 'fld_amount', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_status', key: 'status', name: 'Status', type: 'select', options: ['open', 'approved'] },
        { id: 'fld_region', key: 'region', name: 'Region', type: 'text' },
        { id: 'fld_duedate', key: 'due', name: 'Due', type: 'date' },
        // An order points at a later order of its own table, and at a line, whose table points back:
        // the test data is put in all the same (a relation to a row not in yet is filled in after).
        { id: 'fld_parent', key: 'parent_ref', name: 'Parent', type: 'relation', relation: { table: 'tbl_orders', onDelete: 'setNull' } },
        { id: 'fld_favline', key: 'fav_line', name: 'Favourite line', type: 'relation', relation: { table: 'tbl_lines', onDelete: 'setNull' } },
    ],
    access: { default: 'app', roles: { sales: { read: 'all', create: true, update: 'all', delete: 'none' } }, rowFilters: { sales: 'record.region == viewer.region' } },
};
// Lines of an order: deleted with their order (a cascade), with a value the database keeps (stored computed).
const LINES = {
    id: 'tbl_lines', key: 'lines', name: 'Lines',
    fields: [
        { id: 'fld_order', key: 'order_ref', name: 'Order', type: 'relation', relation: { table: 'tbl_orders', onDelete: 'cascade' } },
        { id: 'fld_qty0', key: 'qty', name: 'Quantity', type: 'number' },
        { id: 'fld_double0', key: 'double_qty', name: 'Double', type: 'computed', computed: { expr: 'qty * 2', stored: true, type: 'number' } },
    ],
    access: { default: 'app', roles: {}, rowFilters: {} },
};
const MODEL = {
    modelVersion: 1, tables: [ORDERS, LINES],
    roles: [{ key: 'sales', label: 'Sales' }, { key: 'clerk', label: 'Clerk' }],
    roleMapping: { default: 'app', byGroup: { 'g-north': 'sales' } },
};

const DEF = {
    schemaVersion: 3, meta: {}, theme: {}, homeScreenId: 's1',
    screens: [{ id: 's1', name: 'Home', sections: [{ id: 'sec1', children: [
        { id: 'btn_new', type: 'button', props: { label: 'New order' }, onClick: 'act_new' },
        { id: 'btn_list', type: 'button', props: { label: 'List' }, onClick: 'act_list' },
        { id: 'btn_many', type: 'button', props: { label: 'Many' }, onClick: 'act_many' },
        // Only sales sees the button that approves: the action is gated by who reaches it.
        { id: 'btn_ok', type: 'button', visibleToRoles: ['sales'], props: { label: 'Approve' }, onClick: 'act_approve' },
    ] }] }],
    roles: [{ id: 'sales', name: 'Sales' }, { id: 'clerk', name: 'Clerk' }],
    actions: {
        act_new: { kind: 'sequence', name: 'New order', steps: [
            { kind: 'create_record', tableId: 'tbl_orders', values: { customer: lit('Test buyer'), amount: lit(10), status: lit('open'), region: lit('North') } },
        ] },
        act_approve: { kind: 'sequence', name: 'Approve', steps: [
            { kind: 'update_record', tableId: 'tbl_orders', recordId: { kind: 'formula', expr: 'item.id' }, values: { status: lit('approved') } },
        ] },
        act_wipe: { kind: 'sequence', name: 'Wipe', steps: [
            { kind: 'delete_record', tableId: 'tbl_orders', recordId: { kind: 'formula', expr: 'item.id' } },
        ] },
        act_note: { kind: 'sequence', name: 'Note', steps: [{ kind: 'set_variable', name: 'seen', value: lit(true) }] },
        // More steps than the run's report keeps (300), then a write: the twin is still put back.
        act_many: { kind: 'sequence', name: 'Many', steps: [
            { kind: 'loop', source: lit(Array.from({ length: 160 }, (_, i) => i)), steps: [{ kind: 'set_variable', name: 'n', value: lit(1) }] },
            { kind: 'loop', source: lit(Array.from({ length: 160 }, (_, i) => i)), steps: [{ kind: 'set_variable', name: 'n', value: lit(2) }] },
            { kind: 'create_record', tableId: 'tbl_orders', values: { customer: lit('Late buyer'), amount: lit(1), status: lit('open'), region: lit('North') } },
        ] },
        act_list: { kind: 'sequence', name: 'List', steps: [{ kind: 'set_variable', name: 'all', value: { kind: 'records', tableId: 'tbl_orders' } }] },
    },
    triggers: [
        { id: 'trg_a', kind: 'record', actionId: 'act_note', tableId: 'tbl_orders', on: ['create'] },
        { id: 'trg_b', kind: 'record', actionId: 'act_note', tableId: 'tbl_orders', on: ['create', 'update'] },
    ],
};

const FIXTURE_ROWS = [
    { $key: 'o1', customer: 'Anna', amount: 100, status: 'open', region: 'North', due: '@today+3d' },
    { $key: 'o2', customer: 'Björn', amount: 200, status: 'open', region: 'South', parent_ref: { $ref: 'orders.o3' }, fav_line: { $ref: 'lines.l3' } },
    { $key: 'o3', customer: 'Céline', amount: 0, status: 'approved', region: 'North' },
];

let appStore;
let dataStore;
let dbStore;
let runner;
let twinMod;
let appId;

/** The rows of the app's own table, as the owner reads them. */
async function appRows() {
    return (await dbStore.query(OWNER, appId, 'SELECT customer, status FROM "orders" ORDER BY customer')).rows;
}

async function saveTest(name, spec, target = 'act_new') {
    const out = await runner.upsertTest({ appId, kind: 'action', target: { actionId: target }, name, spec }, OWNER, runner.defaultTestDeps(), 'person');
    assert.ok(out.ok, JSON.stringify(out));
    return out.test.id;
}

const run = (only, user = OWNER, deps = runner.defaultTestDeps()) => runner.runTests({ appId, ...(only ? { only } : { tier: 'full' }) }, user, deps);

before(async () => {
    await require('../../stores/userStore').initDB();
    appStore = require('../../stores/studioAppStore');
    dataStore = require('../../stores/studioAppDataStore');
    dbStore = require('../../stores/studioAppDbStore');
    await appStore.initDB();
    await dataStore.initDB();
    runner = require('../appTests/runTests.mts');
    twinMod = require('./twin.mts');
    const app = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Twin app' });
    appId = app.id;
    const saved = await appStore.saveDefinition(appId, OWNER, DEF);
    assert.ok(saved && saved.ok, JSON.stringify(saved));
    const model = await dataStore.saveDataModel(appId, OWNER, MODEL);
    assert.ok(model.ok, JSON.stringify(model));
    // The app's own row: a test never changes it.
    const { compileInsert } = require('../queryCompiler');
    const ins = compileInsert(ORDERS, { customer: 'Real customer', amount: 5, status: 'open', region: 'North' }, { createdBy: OWNER, orgId: ORG });
    await dbStore.batch(OWNER, appId, [ins]);
    await twinMod.fixtureStore().putPart(appId, { setKey: 'default', part: 'rows', tableId: 'tbl_orders' }, FIXTURE_ROWS, OWNER);
    await twinMod.fixtureStore().putPart(appId, { setKey: 'default', part: 'rows', tableId: 'tbl_lines' }, [
        { $key: 'l1', order_ref: { $ref: 'orders.o1' }, qty: 2 },
        { $key: 'l2', order_ref: { $ref: 'orders.o1' }, qty: 5 },
        { $key: 'l3', order_ref: { $ref: 'orders.o2' }, qty: 1 },
    ], OWNER);
    await twinMod.fixtureStore().putPart(appId, { setKey: 'default', part: 'personas', tableId: '' }, [
        { key: 'north', role: 'sales', attrs: { region: 'North' } },
        { key: 'grouped', groups: ['g-north'] },
        { key: 'clerk', role: 'clerk' },
    ], OWNER);
}, { timeout: 180_000 });
after(close);

test('a test that writes, writes the twin: the app keeps its rows, the twin is its seed again afterwards', async () => {
    const id = await saveTest('creates one', { expect: [{ path: 'rows.orders.count', op: 'eq', value: 4 }, { path: 'fired.count', op: 'eq', value: 2 }] });
    const before = await appRows();
    const out = await run([id]);
    assert.equal(out.place, 'twin', JSON.stringify(out));
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
    assert.deepEqual(await appRows(), before, 'the app\'s own rows are untouched');
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const rows = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT customer FROM "orders" ORDER BY customer')).rows.map((r) => r.customer);
    assert.deepEqual(rows, ['Anna', 'Björn', 'Céline'], 'the twin is its seed again');
    assert.equal(twin.dirty, false);
    const { rows: events } = await require('../../db').run('SELECT COUNT(*)::int AS n FROM studio_app_record_events');
    assert.equal(events[0].n, 0, 'nothing reached the outbox');
});

test('a write in the twin counts as a row the action writes, as the test the editor proposes asks', async () => {
    const id = await saveTest('writes a row', { expect: [{ path: 'ok', op: 'is', value: true }, { path: 'wouldWrite.count', op: 'gte', value: 1 }] });
    const out = await run([id]);
    assert.equal(out.place, 'twin', JSON.stringify(out));
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
});

test('a write after more steps than the report keeps is still put back', async () => {
    const id = await saveTest('writes late', { expect: [{ path: 'rows.orders.count', op: 'eq', value: 4 }] }, 'act_many');
    // Without the run log: PGlite has one connection, and the log's batches of steps would land
    // inside the twin's transaction (a real pool gives them their own connection).
    const deps = runner.defaultTestDeps();
    const out = await run([id], OWNER, { ...deps, run: { ...deps.run, runLog: undefined } });
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]).slice(0, 600));
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const rows = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT customer FROM "orders" ORDER BY customer')).rows.map((r) => r.customer);
    assert.deepEqual(rows, ['Anna', 'Björn', 'Céline'], 'the late write is gone');
});

test('a delete in the twin comes back after the test, and a given row is gone again', async () => {
    const id = await saveTest('deletes o1', {
        given: { orders: [{ $key: 'g1', customer: 'Given', amount: 1, status: 'open', region: 'North' }] },
        scope: { item: { $ref: 'orders.o1' } },
        expect: [{ path: 'rows.orders.count', op: 'eq', value: 3 }, { path: 'rows.orders.g1.customer', op: 'eq', value: 'Given' }],
    }, 'act_wipe');
    const out = await run([id]);
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const rows = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT customer FROM "orders" ORDER BY customer')).rows.map((r) => r.customer);
    assert.deepEqual(rows, ['Anna', 'Björn', 'Céline']);
});

test('a later row of the same table and a cycle between two tables are put in, and come back after a test that wrote', async () => {
    const id = await saveTest('creates one, then the seed again', { expect: [{ path: 'rows.orders.o2.parent_ref', op: 'eq', value: 'tst_k_o3' }, { path: 'rows.orders.o2.fav_line', op: 'eq', value: 'tst_k_l3' }] });
    const out = await run([id]);
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const o2 = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT parent_ref, fav_line FROM "orders" WHERE id = \'tst_k_o2\'')).rows[0];
    assert.deepEqual(o2, { parent_ref: 'tst_k_o3', fav_line: 'tst_k_l3' }, 'the restore filled the keys of the cycle again');
    // A relation the test data cannot hold is refused when it is saved, in a sentence, and never fails a round.
    const data = require('../appTests/testData.mts');
    const missing = await data.writeTestData(appId, OWNER, { tables: { lines: [{ $key: 'l3', qty: 1, order_ref: { $ref: 'orders.nope' } }] } }, runner.defaultTestDeps());
    assert.equal(missing.key, 'studio_tests.err_data_ref_missing', JSON.stringify(missing));
    const loose = await data.writeTestData(appId, OWNER, { tables: { lines: [{ $key: 'l3', qty: 1, order_ref: { $ref: 'orders.o2' } }, { qty: 1, order_ref: 'rec_somewhere' }] } }, runner.defaultTestDeps());
    assert.equal(loose.key, 'studio_tests.err_data_ref_plain', JSON.stringify(loose));
});

test('a delete that cascades, and a stored computed value, come back with the seed', async () => {
    const id = await saveTest('cascade o1', {
        scope: { item: { $ref: 'orders.o1' } },
        expect: [{ path: 'rows.lines.count', op: 'eq', value: 1 }, { path: 'rows.orders.count', op: 'eq', value: 2 }],
    }, 'act_wipe');
    const out = await run([id]);
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const lines = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT id, order_ref, qty, double_qty FROM "lines" ORDER BY id')).rows;
    assert.deepEqual(lines.map((l) => [l.id, l.order_ref, Number(l.qty), Number(l.double_qty)]), [
        ['tst_k_l1', 'tst_k_o1', 2, 4], ['tst_k_l2', 'tst_k_o1', 5, 10], ['tst_k_l3', 'tst_k_o2', 1, 2],
    ]);
});

test('the twin is in no list of apps, and no twin is made of a twin', async () => {
    const twin = await twinMod.fixtureStore().twinOf(appId);
    assert.ok(twin, 'a twin exists after a run');
    const own = await appStore.getStudioAppsByUser(OWNER);
    assert.deepEqual(own.map((a) => a.id), [appId]);
    const reachable = await appStore.getAccessibleStudioApps(OWNER, [], [ORG]);
    assert.ok(!reachable.some((a) => a.id === twin.twinId));
    assert.deepEqual(await appStore.getStudioAppsByUser(`twin:${appId}`).then((l) => l.map((a) => a.id)), [twin.twinId], 'only its own owner id would list it, and nobody signs in as that');
    await assert.rejects(() => twinMod.fixtureStore().createTwin(twin.twinId, 'x-nested', {}), /could not be made/, 'a twin of a twin is never made');
    // Nor in the organisation's usage view, nor in the count of its apps for data portability.
    const usage = await require('../studioAppQuota').orgAppBreakdown(ORG);
    assert.deepEqual(usage.map((a) => a.id), [appId]);
    const { getKind } = require('../../compliance/dataPortability/exportRegistry');
    const { rows: held } = await require('../../db').run(getKind('studio_apps').heldCountSql, [ORG]);
    assert.equal(held[0].c, 1);
});

test('a persona with a role is a member of the twin; a persona by group gets the mapped role; a role that may not run an action stops', async () => {
    const deps = twinMod.defaultTwinDeps();
    const app = await appStore.getStudioApp(appId);
    const opened = await twinMod.openTwin(app, app.definition, MODEL, deps);
    assert.ok(opened.session, JSON.stringify(opened));
    try {
        const north = await opened.session.viewerOf({ persona: 'north' });
        assert.equal(north.role, 'sales');
        assert.equal(north.region, 'North');
        const grouped = await opened.session.viewerOf({ persona: 'grouped' });
        assert.equal(grouped.role, 'sales', 'the group mapping of the data model gives the role');
        assert.equal(await opened.session.viewerOf({ persona: 'nobody' }), null);
    } finally {
        await opened.session.close();
    }
    const approve = await saveTest('approves as north', { as: 'persona:north', scope: { item: { $ref: 'orders.o1' } }, expect: [{ path: 'rows.orders.o1.status', op: 'eq', value: 'approved' }] }, 'act_approve');
    const clerk = await saveTest('clerk may not approve', { as: 'persona:clerk', scope: { item: { $ref: 'orders.o1' } }, expect: [{ path: 'ok', op: 'eq', value: false }] }, 'act_approve');
    const out = await run([approve, clerk]);
    assert.deepEqual(out.tests.map((t) => t.status), ['passed', 'passed'], JSON.stringify(out.tests));
});

test('a data binding of a persona\'s run reads with the persona\'s rights, not the owner\'s', async () => {
    // north is sales: it reads the orders of its own region only (Anna and Céline, not Björn).
    const id = await saveTest('north lists orders', { as: 'persona:north', expect: [{ path: 'vars.all.length', op: 'eq', value: 2 }] }, 'act_list');
    const out = await run([id]);
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
});

test('a round keeps its hold on the twin while it runs: another round is told the copy is busy', async () => {
    const app = await appStore.getStudioApp(appId);
    const deps = { ...twinMod.defaultTwinDeps(), holdMs: 200 };
    const first = await twinMod.openTwin(app, app.definition, MODEL, deps);
    assert.ok(first.session, JSON.stringify(first));
    try {
        // Longer than one hold: without renewing it, a second round would take the twin and seed it again.
        await new Promise((resolve) => { setTimeout(resolve, 600); });
        const second = await twinMod.openTwin(app, app.definition, MODEL, deps);
        assert.equal(second.unavailable?.code, 'busy', JSON.stringify(second.unavailable ?? 'a second session'));
    } finally {
        await first.session.close();
    }
    const third = await twinMod.openTwin(app, app.definition, MODEL, deps);
    assert.ok(third.session, 'given back, the twin is free');
    await third.session.close();
});

test('the Studio test copy enforces the active rule and has no access to the draft', async () => {
    const { totalWithTests, model } = require('../../stores/lib/businessRules/rules.testkit');
    const made = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Rule test' });
    const copied = { ...model, businessRules: { active: [totalWithTests], activeVersion: 2, draft: [], activatedBy: OWNER } };
    const opened = await twinMod.openTwin(made, DEF, copied, twinMod.defaultTwinDeps());
    assert.ok(opened.session, JSON.stringify(opened.unavailable));
    try {
        const { twinId } = await twinMod.fixtureStore().twinOf(made.id);
        const owner = 'twin:' + made.id;
        const { businessRules } = (await dataStore.getDataModel(twinId, owner)).model;
        assert.equal(businessRules.draft, undefined);
        assert.equal(businessRules.activatedBy, undefined);
        assert.equal(businessRules.active[0].examples, undefined);
        const insert = n => dbStore.exec(owner, twinId, 'INSERT INTO tasks(id, amount) VALUES(?, ?)', ['x', n]);
        await assert.rejects(insert(11), { code: 'business_rule' });
        assert.equal((await insert(10)).changes, 1);
    } finally { await opened.session.close(); }
});

test('a first run holds the new twin before it builds its data model; an app has one twin row at most, and its delete takes it along', async () => {
    const made = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Second app' });
    assert.ok((await appStore.saveDefinition(made.id, OWNER, DEF))?.ok);
    assert.ok((await dataStore.saveDataModel(made.id, OWNER, MODEL)).ok);
    const store = twinMod.fixtureStore();
    const base = twinMod.defaultTwinDeps();
    const heldAtSave = [];
    const deps = { ...base, saveModel: async (...args) => { heldAtSave.push(Boolean((await store.twinOf(made.id))?.busyUntil)); return base.saveModel(...args); } };
    const app = await appStore.getStudioApp(made.id);
    const opened = await twinMod.openTwin(app, app.definition, MODEL, deps);
    assert.ok(opened.session, JSON.stringify(opened));
    await opened.session.close();
    assert.deepEqual(heldAtSave, [true], 'the data model of a new twin is built under the hold');
    const twin = await store.twinOf(made.id);
    const db = require('../../db');
    const second = (id) => db.run('INSERT INTO studio_apps (id, user_id, name, twin_of, created_at) VALUES ($1, $2, \'x\', $3, NOW() + INTERVAL \'1 minute\')', [id, `twin:${made.id}`, made.id]);
    await assert.rejects(() => second('twin_dup1'), /unique|duplicate/i, 'a second twin row is refused');
    // Rows made before the index: the one the twin state names stays, the others go.
    await db.run('DROP INDEX uq_studio_apps_twin_of');
    await second('twin_dup2');
    await db.exec(require('../../stores/studioApp/testFixtures.mts').TWIN_UNIQUE_DDL);
    const { rows: left } = await db.run('SELECT id FROM studio_apps WHERE twin_of = $1', [made.id]);
    assert.deepEqual(left.map((r) => r.id), [twin.twinId]);
    await assert.rejects(() => second('twin_dup3'), /unique|duplicate/i, 'and the index holds again');
    await appStore.deleteStudioApp(made.id, OWNER);
    const { rows: gone } = await db.run('SELECT COUNT(*)::int AS n FROM studio_apps WHERE id = $1 OR twin_of = $2', [twin.twinId, made.id]);
    assert.equal(gone[0].n, 0);
});

test('the twin follows its app into another organisation; it gets no derive mark; an app still on SQLite is told so plainly', async () => {
    const db = require('../../db');
    await db.run('UPDATE studio_apps SET organization_id = $1 WHERE id = $2', ['org-moved', appId]);
    try {
        const app = await appStore.getStudioApp(appId);
        const opened = await twinMod.openTwin(app, app.definition, MODEL);
        assert.ok(opened.session, JSON.stringify(opened));
        await opened.session.close();
        const twin = await twinMod.fixtureStore().twinOf(appId);
        const { rows } = await db.run('SELECT organization_id FROM studio_apps WHERE id = $1', [twin.twinId]);
        assert.equal(rows[0].organization_id, 'org-moved');
        // A write in the twin that could not derive its rows leaves no mark for the background pass.
        const marks = require('../../stores/studioAppData/tableJobs.mts').tableJobStore();
        await marks.markStale(twin.twinId, 'tbl_orders', 'concurrent_write');
        assert.equal(await marks.staleOf(twin.twinId, 'tbl_orders'), null);
    } finally {
        await db.run('UPDATE studio_apps SET organization_id = $1 WHERE id = $2', [ORG, appId]);
    }
    const old = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Old engine' });
    await db.run('UPDATE studio_apps SET engine = $1 WHERE id = $2', ['sqlite', old.id]);
    const out = await twinMod.openTwin(await appStore.getStudioApp(old.id), DEF, MODEL);
    assert.equal(out.unavailable?.key, 'studio_tests.twin_app_engine', JSON.stringify(out));
    assert.match(out.unavailable.error, /still on SQLite/);
});

test('a relative date holds a month later: the twin is seeded again on the new day', async () => {
    const id = await saveTest('due in three days', { expect: [{ path: 'rows.orders.o1.due', op: 'isNotEmpty' }] }, 'act_note');
    const day = (offset) => new Date(Date.UTC(2026, 11, 11 + offset)).toISOString().slice(0, 10);
    for (const offset of [0, 31]) {
        const deps = { ...runner.defaultTestDeps(), twin: (app, def, model) => twinMod.openTwin(app, def, model, { ...twinMod.defaultTwinDeps(), clock: async () => ({ today: day(offset), now: `${day(offset)}T09:00:00Z` }) }) };
        const out = await run([id], OWNER, deps);
        assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
        const twin = await twinMod.fixtureStore().twinOf(appId);
        const due = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT to_char(due, \'YYYY-MM-DD\') AS d FROM "orders" WHERE customer = \'Anna\'')).rows[0].d;
        assert.equal(due, day(offset + 3), `@today+3d on ${day(offset)}`);
    }
});

test('the suite twice, in either order, gives the same result', async () => {
    const all = await runner.listTests({ appId }, OWNER);
    const ids = all.tests.map((t) => t.id);
    const first = await run(ids);
    const second = await run([...ids].reverse());
    const byId = (out) => Object.fromEntries(out.tests.map((t) => [t.id, t.status]));
    assert.deepEqual(byId(second), byId(first));
    assert.deepEqual(byId(await run(ids)), byId(first));
});

test('a builder who is not the owner runs the tests in the twin; nothing in the run is the owner', async () => {
    const deps = runner.defaultTestDeps();
    const builderDeps = { ...deps, run: { ...deps.run, canWrite: (app, userId) => userId === BUILDER || userId === app.userId } };
    const seen = [];
    builderDeps.run.executeStep = async (app, model, step, ctx) => {
        seen.push({ owner: app.userId, viewer: ctx.viewerId, role: ctx.role });
        return deps.run.executeStep(app, model, step, ctx);
    };
    const id = await saveTest('builder run', { expect: [{ path: 'rows.orders.count', op: 'eq', value: 4 }] });
    const out = await runner.runTests({ appId, only: [id] }, BUILDER, builderDeps);
    assert.equal(out.tests?.[0]?.status, 'passed', JSON.stringify(out));
    assert.ok(seen.length > 0);
    for (const s of seen) {
        assert.notEqual(s.owner, OWNER, 'the step ran on the twin, not on the app');
        assert.notEqual(s.viewer, OWNER, 'the step ran as nobody of the owner');
    }
});

const upsert = (kind, target, name, spec) => runner.upsertTest({ appId, kind, target, name, spec }, OWNER, runner.defaultTestDeps(), 'person');

test('a trigger test writes in the twin and counts its own trigger, and every trigger the write starts', async () => {
    const created = await upsert('trigger', { triggerId: 'trg_a' }, 'a new order starts it', {
        write: { table: 'orders', event: 'create', values: { customer: 'X', amount: 1, status: 'open', region: 'North' } },
        expect: [{ path: 'fired', op: 'eq', value: 1 }, { path: 'firedAll.count', op: 'eq', value: 2 }],
    });
    assert.ok(created.ok, JSON.stringify(created));
    const changed = await upsert('trigger', { triggerId: 'trg_a' }, 'a change does not start it', {
        write: { table: 'orders', event: 'update', row: 'o2', values: { amount: 5 } },
        expect: [{ path: 'fired', op: 'eq', value: 0 }, { path: 'rows.orders.o2.amount', op: 'eq', value: 5 }],
    });
    assert.ok(changed.ok, JSON.stringify(changed));
    const out = await run([created.test.id, changed.test.id]);
    assert.deepEqual(out.tests.map((t) => t.status), ['passed', 'passed'], JSON.stringify(out.tests));
    const { rows: events } = await require('../../db').run('SELECT COUNT(*)::int AS n FROM studio_app_record_events');
    assert.equal(events[0].n, 0, 'a trigger in a test is counted, never delivered');
});

test('the access test reads each persona\'s reach in the twin as its role\'s class says, and a probe of a person', async () => {
    const saved = await upsert('access', {}, 'reach', { probes: [{ as: 'persona:north', table: 'orders', read: { count: 2 } }] });
    assert.ok(saved.ok, JSON.stringify(saved));
    const out = await run([saved.test.id]);
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
    const wrong = await upsert('access', {}, 'reach, wrong count', { probes: [{ as: 'persona:north', table: 'orders', read: { count: 3 } }] });
    const failed = await run([wrong.test.id]);
    assert.equal(failed.tests[0].status, 'failed');
    assert.deepEqual(failed.tests[0].failures.map((f) => [f.path, f.actual]), [['probes[0]', 2]], 'north reads the two northern orders, not three');
});

test('access probes respect null comparisons and never ignore an unknown filter', async () => {
    const probe = where => ({ as: 'persona:north', table: 'orders', read: { count: 2, where } });
    const good = await upsert('access', {}, 'no parent', { probes: [probe({ region: 'North', parent_ref: null })] });
    const bad = await upsert('access', {}, 'bad filter', { probes: [probe({ unknown: 'North' })] });
    const out = await run([good.test.id, bad.test.id]);
    assert.equal(out.tests.find(t => t.id === good.test.id).status, 'passed');
    assert.equal(out.tests.find(t => t.id === bad.test.id).status, 'failed');
});

test('an export and a template carry the test data and the personas, and they arrive in the new app', async () => {
    const parts = require('../appParts.mts');
    const { parts: captured } = await parts.captureAppParts(appId);
    assert.deepEqual(captured.testData.map((i) => [i.part, i.table, i.data.length]).sort(), [['personas', '', 3], ['rows', 'tbl_lines', 3], ['rows', 'tbl_orders', 3]]);
    const { captureTemplate } = require('../templateCapture');
    const app = await appStore.getStudioApp(appId);
    const template = captureTemplate({ definition: app.definition, meta: { title: 'With test data' }, parts: captured });
    assert.equal(template.ok, true, JSON.stringify(template.errors));
    assert.equal(template.template.testData.length, 3, 'the template holds the test data');
    const copy = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Copy' });
    assert.ok((await dataStore.saveDataModel(copy.id, OWNER, MODEL)).ok);
    const installed = await parts.installAppParts(copy.id, { testData: template.template.testData }, DEF, OWNER);
    assert.equal(installed.installed.testData, 3, JSON.stringify(installed.warnings));
    const there = await twinMod.fixtureStore().listFixtures(copy.id);
    assert.deepEqual(there.map((p) => [p.part, p.tableId, p.count]).sort(), [['personas', '', 3], ['rows', 'tbl_lines', 3], ['rows', 'tbl_orders', 3]]);
    assert.ok(there.every((p) => p.writtenBy === OWNER), 'who wrote it is the person who installed it');
});

test('the draft\'s two triggers on a new order are named in the test list', async () => {
    const listed = await runner.listTests({ appId }, OWNER);
    assert.deepEqual(listed.scenarios.triggers.map(t => [t.id, t.tableId, t.on]), [
        ['trg_a', 'tbl_orders', ['create']], ['trg_b', 'tbl_orders', ['create', 'update']],
    ]);
    const orders = listed.scenarios.tables.find(t => t.key === 'orders');
    assert.ok(orders.fields.some(f => f.key === 'customer'));
    assert.equal(orders.rows, undefined);
    assert.ok(listed.personas.some(p => p.key === 'north'));
    assert.deepEqual(listed.triggerFindings.map((f) => [f.code, f.event]), [['trigger_twice', 'create']]);
});

/** One saved draft, new MCP calls (including a reconnect), the real job store and twin. */
function isolatedJob(steps, overrides = {}) {
    const { defaultDeps, runAction } = require('../mcpRunAction.mts');
    const deps = defaultDeps();
    const actionId = 'act_batch';
    const draft = { ...DEF, actions: { [actionId]: { kind: 'sequence', background: true, steps } } };
    return (args, user = OWNER) => runAction({ appId, actionId, ...args }, user, {
        ...deps, getApp: async (id) => ({ ...await deps.getApp(id), definition: draft }),
        canWrite: () => true, takeFreeBudget: () => true, takeBudget: () => true, audit: async () => {},
        ...overrides,
    });
}

async function finishIsolated(call, started) {
    assert.equal(started.status, 'running', JSON.stringify(started));
    await require('../backgroundRun.mts')._settled(started.jobId);
    return call({ testJob: 'status', jobId: started.jobId });
}

test('isolated job reads its writes, handles a missing service and restores every row without sending', async () => {
    const before = await appRows();
    const executed = [];
    const real = require('../mcpRunAction.mts').defaultDeps().executeStep;
    const call = isolatedJob([
        { kind: 'create_record', tableId: 'tbl_orders', values: { amount: lit(8), status: lit('open') } },
        { kind: 'http_request', onError: { steps: [{ kind: 'set_variable', name: 'pending', value: lit(true) }] } },
        { kind: 'loop', source: { kind: 'records', tableId: 'tbl_orders' }, steps: [
            { kind: 'ai_generate', prompt: 'Check the item', resultVar: 'label' },
        ] },
        { kind: 'send_email', mode: 'draft' },
    ], { executeStep: (app, model, step, ctx) => {
        executed.push(step.kind);
        assert.notEqual(app.id, appId);
        assert.equal(step.kind, 'create_record');
        return real(app, model, step, ctx);
    } });
    const started = await call({
        testJob: 'start', given: { orders: [{ $key: 'extra', amount: 7, status: 'open' }] },
        mock: { 'steps[1]': { $error: 'private error text', $code: 'integration_off' }, 'steps[2].steps[0]': 'private answer' },
    });
    const done = await finishIsolated(call, started);
    assert.equal(done.status, 'success', JSON.stringify(done));
    assert.deepEqual(executed, ['create_record']);
    assert.equal(done.summary.writeSteps, 1);
    assert.equal(done.summary.handled, 1);
    assert.equal(done.summary.issues[0].code, 'integration_off');
    assert.equal(done.summary.mocked, 6, 'one service, three seeded rows, one extra and one just written');
    assert.equal(done.summary.skipped, 1);
    assert.equal(done.summary.failed, 0);
    assert.equal(done.progress.executed, done.summary.executed);
    assert.doesNotMatch(JSON.stringify(done), /private|Check the item|orders/);
    assert.deepEqual(await appRows(), before);
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const rows = await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT amount FROM "orders"');
    assert.equal(rows.rows.length, FIXTURE_ROWS.length);
    assert.equal(twin.dirty, false);
});

test('isolated job follows background limits beyond 500 steps and two simulated minutes', async () => {
    let now = Date.now();
    let executions = 0;
    const loop = { kind: 'loop', source: lit(Array.from({ length: 180 }, (_, i) => i)), steps: [{ kind: 'code' }] };
    const call = isolatedJob([loop, loop, loop], {
        now: () => now,
        executeStep: async () => { now += 250; executions++; return { ok: true, result: 1 }; },
    });
    const done = await finishIsolated(call, await call({ testJob: 'start' }));
    assert.equal(done.status, 'success', JSON.stringify(done));
    assert.equal(executions, 540);
    assert.ok(done.summary.executed >= executions);
    assert.equal(done.summary.durationMs, 135000);
    assert.ok(JSON.stringify(done).length < 1000);
});

test('an isolated job retains its lock across polls, and only its owner can inspect or stop it', async () => {
    const started = Promise.withResolvers();
    const gate = Promise.withResolvers();
    let executions = 0;
    const call = isolatedJob([{ kind: 'code' }, { kind: 'code' }], {
        executeStep: async () => { executions++; started.resolve(); await gate.promise; return { ok: true }; },
    });
    assert.match((await call({ testJob: 'start', dryRun: false })).error, /dryRun/);
    assert.match((await call({ testJob: 'start' }, BUILDER)).error, /owner/);
    const job = await call({ testJob: 'start' });
    assert.ok(job.jobId, JSON.stringify(job));
    try {
        await Promise.race([started.promise, require('../backgroundRun.mts')._settled(job.jobId)]);
        const poll = { testJob: 'status', jobId: job.jobId };
        assert.equal((await call(poll)).status, 'running');
        assert.match((await call(poll, BUILDER)).error, /owner/);
        assert.match((await call({ ...poll, actionId: 'other' })).error, /not found/);
        assert.match((await call({ ...poll, testJob: 'cancel' }, BUILDER)).error, /owner/);
        assert.match((await call({ testJob: 'start' })).error, /another|already/i);
        assert.equal((await call({ ...poll, testJob: 'cancel' })).status, 'cancelling');
    } finally { gate.resolve(); }
    assert.equal((await finishIsolated(call, job)).status, 'cancelled');
    assert.equal(executions, 1, 'no next step after cancellation');
});

test('a missing external mock fails closed and never reaches the executor', async () => {
    let executions = 0;
    const call = isolatedJob([{ kind: 'ai_generate', prompt: 'Check the item' }], {
        executeStep: async () => { executions++; return { ok: true }; },
    });
    const done = await finishIsolated(call, await call({ testJob: 'start' }));
    assert.equal(done.status, 'error');
    assert.equal(done.summary.issues[0].code, 'needs_mock');
    assert.equal(executions, 0);
});

test('a pinned model preview measures the application rows, leaves writes and triggers alone, and attributes the call', async (t) => {
    const runtime = require('../aiRuntime');
    const before = await appRows();
    const version = (await appStore.getStudioApp(appId)).definitionVersion;
    let sent;
    let attribution;
    t.mock.method(runtime, 'resolveOwnerModel', async () => ({ modelId: 'sample', tierName: 'standard' }));
    t.mock.method(runtime, 'runTextWithTools', async (_app, _model, args) => {
        sent = args.user;
        attribution = require('../usageAttribution').usageAttributionFields();
        return { text: 'private answer' };
    });
    const call = isolatedJob([
        { kind: 'create_record', tableId: 'tbl_orders', values: { customer: lit('never inserted') } },
        { kind: 'ai_generate', prompt: 'Summarize', sourceReport: true, promptContext: { kind: 'records', tableId: 'tbl_orders' } },
        { kind: 'delete_record', tableId: 'tbl_orders', recordId: lit('any') },
        { kind: 'send_email', mode: 'draft' },
    ], { previewBudgets: () => [] });
    const done = await finishIsolated(call, await call({
        testJob: 'start', dryRun: true, expectVersion: version,
        modelPreview: { allowLiveModels: true, maxModelSteps: 1 },
    }));
    assert.equal(done.status, 'success', JSON.stringify(done));
    assert.deepEqual(attribution, { actor_user_id: OWNER, run_id: done.jobId });
    assert.ok(sent.includes(before[0].customer));
    assert.ok(!sent.includes('never inserted'));
    assert.equal(done.summary.coverage.rowsIncluded, before.length);
    assert.equal(done.summary.writeSteps, 0);
    assert.equal(done.summary.skipped, 3);
    assert.ok(!JSON.stringify(done).includes(before[0].customer));
    assert.deepEqual(await appRows(), before);
    const { rows } = await require('../../db').run('SELECT COUNT(*)::int AS n FROM studio_app_record_events');
    assert.equal(rows[0].n, 0);
});
