'use strict';

/**
 * Screen tests, end to end on a real Postgres (PGlite behind the real db.js) through the real runner
 * and stores; the headless browser page is stood in for by the testkit's probe (the page itself,
 * and what it must not do, is the journey on the dev stack and services/appStudioProbe.test.js).
 *
 *   - a test of a button fails when the action behind it changes, and says which step and which button
 *   - a role that loses a button fails the reach check, a persona by group sees the screen of the
 *     role the mapping gives it, a screen the role may not open is a result, not an error
 *   - a change that only comes from the platform's renderer is a line of its own and never fails
 *   - a page that makes a network request fails the test
 *   - a public page that submits a form writes only in the test copy
 *   - the assistant proposes a baseline and never approves it; a person approves it
 *   - after a person is erased by their value, it is in no baseline; baselines travel as proposals
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appTests/screenTest.pg.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { fakeProbe } = require('./screen.testkit');

const { close } = usePglitePool();

const OWNER = 'u-screen-owner';
const ORG = 'org-screen';
const lit = (value) => ({ kind: 'static', value });

const ORDERS = {
    id: 'tbl_orders', key: 'orders', name: 'Orders',
    fields: [
        { id: 'fld_customer', key: 'customer', name: 'Customer', type: 'text' },
        { id: 'fld_status', key: 'status', name: 'Status', type: 'select', options: ['open', 'approved'] },
    ],
    access: { default: 'app', roles: { sales: { read: 'all', create: true, update: 'all', delete: 'none' }, clerk: { read: 'all', create: true, update: 'all', delete: 'none' }, public: { read: 'none', create: true, update: 'none', delete: 'none' } }, rowFilters: {} },
};
const MODEL = {
    modelVersion: 1, tables: [ORDERS],
    roles: [{ key: 'sales', label: 'Sales' }, { key: 'clerk', label: 'Clerk' }],
    roleMapping: { default: 'app', byGroup: { 'g-north': 'sales' } },
};

const CREATE = (customer) => ({ kind: 'sequence', name: 'New order', steps: [{ kind: 'create_record', tableId: 'tbl_orders', values: { customer: lit(customer), status: lit('open') } }] });
const SEND = { kind: 'sequence', name: 'Send form', steps: [{ kind: 'create_record', tableId: 'tbl_orders', values: { customer: lit('A visitor'), status: lit('open') } }] };

const definition = () => ({
    schemaVersion: 3, meta: { name: 'Screens' }, theme: {}, homeScreenId: 's_home',
    screens: [
        { id: 's_home', name: 'Home', sections: [{ id: 'sec1', children: [
            { id: 'btn_new', type: 'button', props: { label: 'New order' }, onClick: 'act_new' },
            { id: 'btn_ok', type: 'button', visibleToRoles: ['sales'], props: { label: 'Approve' }, onClick: 'act_note' },
        ] }] },
        { id: 's_sales', name: 'Sales only', visibleToRoles: ['sales'], sections: [{ id: 'sec2', children: [{ id: 'txt_sales', type: 'text', props: { text: 'Pipeline' } }] }] },
        { id: 's_public', name: 'Contact', sections: [{ id: 'sec3', children: [
            { id: 'btn_send', type: 'button', props: { label: 'Send' }, onClick: 'act_send' },
        ] }] },
    ],
    roles: [{ id: 'sales', name: 'Sales' }, { id: 'clerk', name: 'Clerk' }],
    publicAccess: { screenIds: ['s_public'], entryScreenId: 's_public' },
    actions: {
        act_new: CREATE('Test buyer'),
        act_note: { kind: 'sequence', name: 'Note', steps: [{ kind: 'set_variable', name: 'seen', value: lit(true) }] },
        act_send: SEND,
    },
});

let appStore;
let dataStore;
let dbStore;
let runner;
let twinMod;
let screenKind;
let baselines;
let approval;
let appId;
const db = () => require('../../db');

const run = async (id) => (await runner.runTests({ appId, only: [id] }, OWNER, runner.defaultTestDeps())).tests[0];
const save = async (name, spec, target = { screenId: 's_home' }, kind = 'screen') => {
    const out = await runner.upsertTest({ appId, kind, target, name, spec }, OWNER, runner.defaultTestDeps(), 'person');
    assert.ok(out.ok, JSON.stringify(out));
    return out.test.id;
};
const ownerRows = async () => (await dbStore.query(OWNER, appId, 'SELECT customer FROM "orders" ORDER BY customer')).rows;
const usingProbe = (opts) => { const calls = []; screenKind._setScreenProbe(fakeProbe({ ...opts, calls })); return calls; };

before(async () => {
    await require('../../stores/userStore').initDB();
    appStore = require('../../stores/studioAppStore');
    dataStore = require('../../stores/studioAppDataStore');
    dbStore = require('../../stores/studioAppDbStore');
    await appStore.initDB();
    await dataStore.initDB();
    runner = require('./runTests.mts');
    twinMod = require('../goLive/twin.mts');
    screenKind = require('./kinds/screen.mts');
    baselines = require('./baselines.mts');
    approval = require('./baselineApproval.mts');
    const app = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Screens app' });
    appId = app.id;
    assert.ok((await appStore.saveDefinition(appId, OWNER, definition()))?.ok);
    assert.ok((await dataStore.saveDataModel(appId, OWNER, MODEL)).ok);
    const { compileInsert } = require('../queryCompiler');
    await dbStore.batch(OWNER, appId, [compileInsert(ORDERS, { customer: 'Real customer', status: 'open' }, { createdBy: OWNER, orgId: ORG })]);
    const fx = twinMod.fixtureStore();
    await fx.putPart(appId, { setKey: 'default', part: 'rows', tableId: 'tbl_orders' }, [{ $key: 'o1', customer: 'Anna', status: 'open' }], OWNER);
    await fx.putPart(appId, { setKey: 'default', part: 'personas', tableId: '' }, [
        { key: 'sales', role: 'sales' }, { key: 'grouped', groups: ['g-north'] }, { key: 'clerk', role: 'clerk' },
    ], OWNER);
}, { timeout: 180_000 });
after(async () => { screenKind._setScreenProbe(); await close(); });

test('the public test choices include only pages and actions exposed to visitors', async () => {
    const { scenarios } = await runner.listTests({ appId }, OWNER);
    assert.deepEqual(scenarios.public, { screenIds: ['s_public'], actionIds: ['act_send'] });
});

test('a test of a button fails when the action behind it changes, and says which step and which button', async () => {
    usingProbe();
    const id = await save('new order button', { as: 'persona:sales', journey: [{ click: 'btn_new' }], expect: [{ path: 'rows.orders.count', op: 'eq', value: 2 }] });
    const before = await ownerRows();
    const green = await run(id);
    assert.equal(green.status, 'passed', JSON.stringify(green));
    assert.deepEqual(await ownerRows(), before, 'the app\'s own rows are untouched: the click wrote in the test copy only');
    // The action now stops at its first step: the result names the step of the journey, the button and the step of the action.
    const def = definition();
    def.actions.act_new = { kind: 'sequence', name: 'New order', steps: [{ kind: 'raise_error', message: lit('Nope') }] };
    assert.ok((await appStore.saveDefinition(appId, OWNER, def))?.ok);
    const red = await run(id);
    assert.equal(red.status, 'failed', JSON.stringify(red));
    const line = red.failures.find((f) => f.path === 'journey[0]');
    assert.ok(line, JSON.stringify(red.failures));
    assert.match(line.reason, /Step 1, on “New order”, ran the action “New order”, which stopped at step 1: /);
    assert.ok(red.notes.some((n) => n.includes('Step 1 (New order)')));
    assert.ok((await appStore.saveDefinition(appId, OWNER, definition()))?.ok);
});

test('a persona by group sees the screen of the role the mapping gives it, and a screen its role may not open is a result', async () => {
    usingProbe();
    const shown = await save('sales sees pipeline', { as: 'persona:grouped', expect: [{ path: 'screen.shown', op: 'is', value: true }, { path: 'dom.text', op: 'contains', value: 'screen text' }] }, { screenId: 's_sales' });
    assert.equal((await run(shown)).status, 'passed');
    const hidden = await save('clerk does not', { as: 'persona:clerk', expect: [{ path: 'screen.shown', op: 'is', value: false }] }, { screenId: 's_sales' });
    const out = await run(hidden);
    assert.equal(out.status, 'passed', JSON.stringify(out));
    const wrong = await save('clerk expects text', { as: 'persona:clerk', expect: [{ path: 'dom.text', op: 'contains', value: 'Pipeline' }] }, { screenId: 's_sales' });
    const bad = await run(wrong);
    assert.equal(bad.status, 'failed', 'a screen the role may not open fails an expectation of its text, it is no error');
    assert.equal(bad.failures[0].reasonMsg.key, 'studio_tests.screen_not_shown');
});

test('a hidden screen cannot pass a baseline or journey that never ran', async () => {
    const calls = usingProbe();
    const target = { screenId: 's_sales' };
    const as = 'persona:clerk';
    const look = await save('hidden look', { as, baseline: true }, target);
    const click = await save('hidden journey', { as, journey: [{ click: 'txt_sales' }], expect: [{ path: 'ok', op: 'is', value: true }] }, target);
    for (const id of [look, click]) {
        const report = await run(id);
        assert.equal(report.status, 'failed');
        assert.equal(report.failures[0].reasonMsg.key, 'studio_tests.screen_not_shown');
    }
    assert.equal(calls.length, 0);
});

test('bad fixture rows fail the screen test alone and leave the rest of the round usable', async () => {
    usingProbe();
    const expect = [{ path: 'screen.shown', op: 'is', value: true }];
    const broken = await save('A missing table', { expect, given: { missing: [{ amount: 1 }] } });
    const good = await save('B unaffected screen', { expect });
    const out = await runner.runTests({ appId, only: [broken, good] }, OWNER);
    assert.deepEqual(out.tests.map(t => [t.id, t.status, t.code]), [[broken, 'error', 'test_data'], [good, 'passed', undefined]]);
});

test('a role that loses a button fails the reach check', async () => {
    usingProbe();
    // The live version shows the button to every role; the draft shows it to sales only.
    const live = definition();
    live.screens[0].sections[0].children[1] = { id: 'btn_ok', type: 'button', props: { label: 'Approve' }, onClick: 'act_note' };
    await db().run('UPDATE studio_apps SET published_definition = $2::jsonb WHERE id = $1', [appId, JSON.stringify(live)]);
    const id = await save('clerk keeps the approve button', { as: 'persona:clerk', reach: true, expect: [{ path: 'dom.node.btn_new.exists', op: 'is', value: true }] });
    const out = await run(id);
    assert.equal(out.status, 'failed', JSON.stringify(out));
    assert.equal(out.failures[0].path, 'reach.btn_ok.act_note');
    assert.equal(out.failures[0].reasonMsg.key, 'studio_tests.reach_button_lost');
    const sales = await save('sales keeps the approve button', { as: 'persona:sales', reach: true, expect: [{ path: 'dom.node.btn_ok.exists', op: 'is', value: true }] });
    assert.equal((await run(sales)).status, 'passed');
    await db().run('UPDATE studio_apps SET published_definition = NULL WHERE id = $1', [appId]);
});

test('the renderer of the platform changing the look is a line of its own and never fails a test; the app changing it does', async () => {
    const id = await save('look', { as: 'persona:sales', baseline: true, expect: [{ path: 'dom.node.btn_new.exists', op: 'is', value: true }] });
    usingProbe({ look: 'LOOK A', stamp: 'renderer-1' });
    const first = await run(id);
    assert.equal(first.status, 'error');
    assert.equal(first.code, 'no_baseline');
    assert.equal((await approval.readBaseline(appId, id, OWNER)).proposed.snapshot, 'LOOK A', 'the run left the drawing as a proposal');
    const approved = await approval.approveBaseline(appId, id, OWNER, 0);
    assert.equal(approved.ok, true, JSON.stringify(approved));
    assert.equal((await run(id)).status, 'passed');
    // A new renderer, the same app: the text differs, the verdict does not.
    usingProbe({ look: 'LOOK A with other css', stamp: 'renderer-2' });
    const platform = await run(id);
    assert.equal(platform.status, 'passed', JSON.stringify(platform));
    assert.ok(platform.notes.some((n) => /renderer or the house style of Bee Flow changed/.test(n)), JSON.stringify(platform.notes));
    assert.equal((await approval.readBaseline(appId, id, OWNER)).platformOnly, true);
    // The same renderer and another look: the app changed it, so the test fails and the new look waits for a person.
    usingProbe({ look: 'LOOK B', stamp: 'renderer-1' });
    const changed = await run(id);
    assert.equal(changed.status, 'failed', JSON.stringify(changed));
    assert.equal(changed.failures[0].path, 'snapshot');
    const view = await approval.readBaseline(appId, id, OWNER);
    assert.equal(view.approved.snapshot, 'LOOK A');
    assert.equal(view.proposed.snapshot, 'LOOK B');
});

test('the page makes no network request: an attempt fails the test', async () => {
    usingProbe({ net: ['fetch /api/studio-apps/x/records'] });
    const id = await save('no network', { as: 'persona:sales', expect: [{ path: 'dom.text', op: 'contains', value: 'screen text' }] });
    const out = await run(id);
    assert.equal(out.status, 'error');
    assert.equal(out.code, 'page_request');
});

test('a screen that was not drawn is never a pass: it is infra, and a server without a renderer says so', async () => {
    screenKind._setScreenProbe(async () => ({ ok: false, code: 'infra', reason: '1 part of the screen still show a loading state' }));
    const id = await save('not drawn', { as: 'persona:sales', expect: [{ path: 'dom.text', op: 'contains', value: 'x' }] });
    const out = await run(id);
    assert.equal(out.status, 'infra');
    assert.match(out.error, /still show a loading state/);
    screenKind._setScreenProbe(null);
    const none = await run(id);
    assert.equal(none.status, 'infra');
    assert.equal(none.code, 'no_renderer');
});

test('a public page that submits a form writes only in the test copy', async () => {
    const calls = usingProbe();
    const id = await save('contact form', { journey: [{ click: 'btn_send' }], expect: [{ path: 'rows.orders.count', op: 'eq', value: 2 }] }, { screenId: 's_public' }, 'public');
    const before = await ownerRows();
    const out = await run(id);
    assert.equal(out.status, 'passed', JSON.stringify(out));
    assert.equal(calls.at(-1).role, 'public', 'drawn as the anonymous visitor');
    assert.deepEqual(await ownerRows(), before, 'the visitor wrote in the test copy only');
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const rows = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT customer FROM "orders" ORDER BY customer')).rows.map((r) => r.customer);
    assert.deepEqual(rows, ['Anna'], 'and the copy is its seed again afterwards');
});

test('the assistant proposes a baseline and never approves it; a person does', async () => {
    usingProbe({ look: 'LOOK P', stamp: 'renderer-9' });
    const id = await save('proposal', { as: 'persona:sales', baseline: true, expect: [] });
    const proposed = await approval.proposeBaseline({ appId, testId: id }, OWNER);
    assert.equal(proposed.ok, true, JSON.stringify(proposed));
    assert.match(proposed.prompt, /Approve how the screen looks now/);
    const row = await baselines.baselineStore().getBaseline(appId, id);
    assert.equal(row.approved, null, 'a proposal approves nothing');
    assert.equal(row.proposed.snapshot, 'LOOK P');
    const tool = require('../builderTools/tools/app_propose_baseline.js');
    assert.equal(tool.mutating, false);
    assert.equal(Object.keys(require('../builderTools')).includes('app_approve_baseline'), false);
    const stale = await approval.approveBaseline(appId, id, OWNER, 7);
    assert.equal(stale.status, 409, 'a person who looked at an older state is refused');
    assert.equal((await approval.approveBaseline(appId, id, OWNER, 0)).ok, true);
    assert.equal((await baselines.baselineStore().getBaseline(appId, id)).approved.snapshot, 'LOOK P');
});

test('after a person is erased by their value it is in no baseline; looks travel with the app as proposals', async () => {
    usingProbe({ look: 'Dear Maria Zeta, welcome', stamp: 'renderer-1' });
    const id = await save('with a name', { as: 'persona:sales', baseline: true, expect: [] });
    await run(id);
    assert.equal((await approval.approveBaseline(appId, id, OWNER)).ok, true);
    // Out: the approved look follows the test.
    const part = require('./baselinePart.mts');
    const items = await part.captureBaselines(appId);
    const mine = items.find((i) => i.name === 'with a name');
    assert.equal(mine.snapshot, 'Dear Maria Zeta, welcome');
    // In: it arrives as a proposal, never as an approval.
    const other = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Copy' });
    assert.ok((await appStore.saveDefinition(other.id, OWNER, definition()))?.ok);
    assert.ok((await dataStore.saveDataModel(other.id, OWNER, MODEL)).ok);
    const tests = require('../../stores/studioApp/tests.mts');
    void tests;
    const made = await runner.upsertTest({ appId: other.id, kind: 'screen', target: { screenId: 's_home' }, name: 'with a name', spec: { as: 'persona:sales', baseline: true, expect: [] } }, OWNER, runner.defaultTestDeps(), 'person');
    assert.ok(made.ok, JSON.stringify(made));
    const installed = await part.installBaselines(other.id, items);
    assert.equal(installed.added, 1);
    const arrived = await baselines.baselineStore().getBaseline(other.id, made.test.id);
    assert.equal(arrived.approved, null);
    assert.equal(arrived.proposed.snapshot, 'Dear Maria Zeta, welcome');
    // Erase: the value leaves every baseline that holds it.
    const { eraseSubjectFromTests } = require('../goLive/testErase.mts');
    await eraseSubjectFromTests(appId, 'tbl_orders', { value: 'Maria Zeta', fields: ['customer'] });
    assert.equal((await baselines.baselineStore().getBaseline(appId, id)), null, 'the baseline that held the name lapsed');
    const untouched = await baselines.baselineStore().getBaseline(other.id, made.test.id);
    assert.ok(untouched, 'another app\'s baseline is not touched');
});
