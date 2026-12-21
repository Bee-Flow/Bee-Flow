'use strict';

/**
 * The test kind `component` (./component.mts) through the real runner (../runTests.mts) and the real
 * test store on PGlite; the headless renderer is replaced by a function that answers like it.
 * It is in the catalogue of kinds, it fails on a changed prop before anything is drawn, it is
 * never green without a drawing, and the fast round runs it when the import graph of the build
 * reaches the component.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/appTests/kinds/component.test.js
 */

process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb } = require('../../../testUtils/pgliteDb');
const { makeTestStore } = require('../../../stores/studioApp/tests.mts');
// The table's DDL as shipped; schema.js reads its db handle and logger from the store's deps.
require('../../../stores/studioApp/deps').install({ db: { exec: async () => {} }, log: { warn() {}, info() {}, error() {} } });
const { APP_TESTS_DDL } = require('../../../stores/studioApp/schema.js');
const { upsertTest, runTests, listTests } = require('../runTests.mts');
const { builderUpsertTest } = require('../../builderTools/runTools.mts');
const { MAX_RENDERS_PER_TURN } = require('../../screenRenderer.mts');
const { TEST_KIND_NAMES } = require('../kinds.mts');
const { resetRunWindows } = require('../../mcpRunAction.mts');
const { _setComponentRenderer, judgeDrawn } = require('./component.mts');
const { componentsTouched, importClosure } = require('../../code/componentImpact.mts');
const { renameCodeProp } = require('../../../shared/appDefinition/codeOps.mjs');
const { timelineApp } = require('../../code/code.testkit.mts');

const OWNER = 'user_owner';
const { pg, db } = pgliteDb();
const store = makeTestStore(db, { revisionsMax: () => 50 });
let appRow;
let drawn;

const deps = () => ({
    run: {
        getApp: async (id) => (id === appRow.id ? appRow : null),
        canWrite: (_app, userId) => userId === OWNER,
        getDataModel: async () => ({ model: { tables: [] } }),
        audit: async () => {}, log: { warn() {} }, now: () => Date.now(),
        limits: () => ({ perMinute: 10, budgetMs: 60_000, maxExecuted: 500 }),
    },
    store: () => store,
    audit: async () => {},
});

const TITLE_TEST = {
    kind: 'component', target: { component: 'OrderTimeline' }, name: 'shows its title',
    spec: { values: { title: 'Open orders', orders: [{ name: 'A', status: 'new', amount: 3 }] }, mocks: { events: { approve: true } }, expect: [{ path: 'text', op: 'contains', value: 'Open orders' }, { path: 'errors', op: 'isEmpty' }] },
};
const upsert = (args) => upsertTest({ appId: 'app_1', ...args }, OWNER, deps(), 'ai');
const runAll = (args = {}) => runTests({ appId: 'app_1', ...args }, OWNER, deps());

before(async () => {
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL)');
    await pg.exec(APP_TESTS_DDL);
    await pg.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_1', $1)", [OWNER]);
});
after(async () => { _setComponentRenderer(); await pg.close(); });

beforeEach(async () => {
    await pg.query('DELETE FROM studio_app_tests');
    appRow = { id: 'app_1', userId: OWNER, name: 'Orders', organizationId: null, definition: timelineApp([]), definitionVersion: 1 };
    drawn = [];
    // Draws "<title> (<count>)" like the testkit's component does, from the values it is handed.
    _setComponentRenderer(async (input) => {
        drawn.push(input);
        return { ok: true, png: Buffer.from(''), dataUrl: '', width: 1, height: 1, text: `${input.values.title} (${(input.values.orders || []).length})`, calls: [], frameLog: [], errors: [] };
    });
    resetRunWindows();
});

const builderSave = (wrap, input = TITLE_TEST, tests = deps()) => builderUpsertTest(wrap, input, { run: tests.run, tests });

test('a builder save verifies only the exact component revision, even if a different test is named after its id', async () => {
    const wrap = { appId: appRow.id, userId: OWNER };
    const first = await upsert(TITLE_TEST);
    await upsert({ ...TITLE_TEST, name: first.test.id });
    const out = await builderSave(wrap);
    assert.equal(out.ok, true);
    assert.equal(out.verification.status, 'passed');
    assert.equal(out.test.status, 'passed');
    assert.equal(wrap._screenshotsThisTurn, 1);
    assert.equal(drawn.length, 1);
    const written = await store.listTests(appRow.id);
    assert.equal(written.find(t => t.id === first.test.id).lastStatus, 'passed');
    assert.notEqual(written.find(t => t.name === first.test.id).lastStatus, 'passed');
    const stale = await runTests({ appId: appRow.id, tier: 'full' }, OWNER, deps(), { id: out.test.id, revision: out.test.revision + 1 });
    assert.equal(stale.verdict, 'not_run');
    assert.equal(drawn.length, 1);
});

test('a broken interaction returns actionable feedback to the builder without leaking the rendered text or reply', async () => {
    const wrap = { appId: appRow.id, userId: OWNER };
    _setComponentRenderer(async () => ({ ok: true, text: 'sample result', interaction: { index: 0, target: 'Open orders' } }));
    const out = await builderSave(wrap, { ...TITLE_TEST, spec: { ...TITLE_TEST.spec, journey: [{ click: 'Open orders' }] } });
    assert.equal(out.ok, true);
    assert.equal(out.verification.status, 'failed');
    assert.deepEqual(out.verification.failed, [{ path: 'journey[0]', op: 'fits' }]);
    assert.match(out.verification.hint, /app_code_edit.*app_run_tests/);
    assert.doesNotMatch(JSON.stringify(out.verification), /sample result|Open orders/);
});

test('saving still works without a render budget and a lost check never reports success', async () => {
    const wrap = { appId: appRow.id, userId: OWNER };
    const spent = await builderSave({ ...wrap, _screenshotsThisTurn: MAX_RENDERS_PER_TURN });
    assert.equal(spent.ok, true);
    assert.equal(spent.verification.status, 'not_run');
    assert.equal(drawn.length, 0);
    const failed = await builderSave(wrap, TITLE_TEST, { ...deps(), store: () => ({
        ...store, recordTestStatuses: async () => { throw new Error('test store unavailable'); },
    }) });
    assert.equal(failed.ok, true);
    assert.equal(failed.verification.status, 'not_run');
    assert.equal(drawn.length, 1);
    const denied = await builderSave({ ...wrap, userId: 'other' });
    assert.ok(denied.error);
    assert.equal(drawn.length, 1);
});

test('the catalogue of test kinds knows component, and the list offers it', async () => {
    assert.ok(TEST_KIND_NAMES.includes('component'));
    assert.ok((await listTests({ appId: 'app_1' }, OWNER, deps())).kinds.includes('component'));
});

test('a component test is written with app_upsert_test and runs against the fake broker; nothing of the app is read', async () => {
    const saved = await upsert(TITLE_TEST);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.test.labelKey, 'studio_tests.label_component');
    const round = await runAll();
    assert.equal(round.verdict, 'passed', JSON.stringify(round.tests));
    assert.equal(drawn.length, 1);
    assert.deepEqual(drawn[0].mocks, { events: { approve: true } }, 'the fake broker answers from the test\'s mocks');
    assert.deepEqual(drawn[0].values.orders, [{ name: 'A', status: 'new', amount: 3 }], 'a binding prop gets its rows as given');
});

test('a component test fails on a changed prop, naming it, before anything is drawn', async () => {
    await upsert(TITLE_TEST);
    appRow.definition = renameCodeProp(appRow.definition, 'OrderTimeline', 'title', 'heading');
    appRow.definitionVersion += 1;
    const round = await runAll({ tier: 'full' });
    const [t] = round.tests;
    assert.equal(t.status, 'failed');
    assert.equal(t.failures[0].path, 'values.title');
    assert.match(t.failures[0].reason, /no prop "title"/);
    assert.deepEqual(t.failures[0].reasonMsg, { key: 'studio_tests.component_prop_gone', values: { prop: 'title', declared: 'orders, heading, tone' } });
    assert.equal(drawn.length, 0, 'not drawn: the values no longer fit');
});

const reasonKeys = (report) => report.failures.map((f) => [f.path, f.reasonMsg && f.reasonMsg.key]);

test('a renamed event, a row without a declared field, or null for a required prop make a saved test red, saying which, before anything is drawn', async () => {
    await upsert(TITLE_TEST);
    appRow.definition = timelineApp([], { codeComponents: { OrderTimeline: { ...appRow.definition.codeComponents.OrderTimeline, events: { accept: { returns: true } } } } });
    let [report] = (await runAll({ tier: 'full' })).tests;
    assert.equal(report.status, 'failed');
    assert.deepEqual(reasonKeys(report), [['mocks.events.approve', 'studio_tests.component_mock_unknown_event']]);
    assert.equal(drawn.length, 0);

    // The shape gains a field after the test was saved: its rows no longer fit.
    const decl = timelineApp().codeComponents.OrderTimeline;
    const orders = { ...decl.props.orders, shape: { fields: { ...decl.props.orders.shape.fields, region: 'string' } } };
    appRow.definition = timelineApp([], { codeComponents: { OrderTimeline: { ...decl, props: { ...decl.props, orders } } } });
    [report] = (await runAll({ tier: 'full' })).tests;
    assert.equal(report.status, 'failed', 'a row without "region", which the shape declares now');
    assert.deepEqual(reasonKeys(report), [['values.orders', 'studio_tests.component_prop_shape']]);
    assert.match(report.failures[0].reason, /no field "region"/);
});

test('null is no value: not for a required prop, not for a scalar prop; a binding may be null (no rows yet)', () => {
    const { valueProblems } = require('../../code/componentValues.mts');
    const decl = { props: { title: { type: 'string', required: true }, count: { type: 'int' }, rows: { type: 'binding', shape: { fields: { name: 'string' } } } } };
    assert.deepEqual(valueProblems(decl, { title: null, count: null, rows: null }).map((p) => [p.prop, p.problem]), [['title', 'type'], ['count', 'type']]);
    assert.deepEqual(valueProblems(decl, { count: 2 }).map((p) => [p.prop, p.problem]), [['title', 'required']]);
    assert.deepEqual(valueProblems(decl, { title: 'x', rows: [{ name: 3 }] }).map((p) => p.problem), ['shape']);
    const tableDecl = { props: { rows: { type: 'binding', shape: { table: 'tbl_o' } } } };
    const model = { tables: [{ id: 'tbl_o', fields: [{ key: 'amount', type: 'number' }] }] };
    assert.deepEqual(valueProblems(tableDecl, { rows: [{ amount: 'x' }] }, model).map((p) => p.problem), ['shape'], 'a table shape is read from the data model');
    assert.deepEqual(valueProblems(tableDecl, { rows: [{ amount: 2 }] }, model), []);
});

test('a changed drawing fails an expectation; no drawing at all is infra, never a pass', async () => {
    await upsert(TITLE_TEST);
    _setComponentRenderer(async () => ({ ok: true, png: Buffer.from(''), dataUrl: '', width: 1, height: 1, text: 'Something else', calls: [], frameLog: [], errors: [] }));
    assert.equal((await runAll({ tier: 'full' })).tests[0].status, 'failed');
    _setComponentRenderer(async () => ({ ok: false, code: 'unavailable', reason: 'the browser is not reachable' }));
    const infra = (await runAll({ tier: 'full' })).tests[0];
    assert.equal(infra.status, 'infra');
    assert.match(infra.error, /browser/);
});

test('a write is checked against the component: an unknown component, a wrong value, an unknown mock, a bad expectation', async () => {
    assert.match((await upsert({ ...TITLE_TEST, target: { component: 'Nope' } })).error, /no code component "Nope"/);
    assert.match((await upsert({ ...TITLE_TEST, spec: { ...TITLE_TEST.spec, values: { title: 3 } } })).error, /takes a string|"title"/);
    assert.match((await upsert({ ...TITLE_TEST, spec: { ...TITLE_TEST.spec, mocks: { events: { reject: true } } } })).error, /no event "reject"/);
    assert.match((await upsert({ ...TITLE_TEST, spec: { ...TITLE_TEST.spec, expect: [{ path: 'vars', op: 'is', value: 1 }] } })).error, /text, calls, errors or layout/);
});

test('the fit check uses the inner document after interaction and never passes without a measurement', async () => {
    const widthTest = { ...TITLE_TEST, spec: { ...TITLE_TEST.spec, viewport: 'mobile', expect: [{ path: 'layout', op: 'fits' }] } };
    assert.ok((await upsert(widthTest)).test);
    const check = async layout => {
        _setComponentRenderer(async input => {
            assert.equal(input.viewport, 'mobile');
            return { ok: true, width: 390, height: 844, text: '', errors: [], calls: [], layout };
        });
        return (await runAll({ tier: 'full' })).tests[0];
    };
    assert.equal((await check()).status, 'infra');
    const tooWide = await check({ available: 358, content: 380 });
    assert.equal(tooWide.status, 'failed');
    assert.equal(tooWide.failures[0].path, 'layout');
    assert.equal(tooWide.failures[0].expected, 358);
    assert.equal(tooWide.failures[0].actual, 380);
    assert.equal((await check({ available: 358, content: 359 })).status, 'passed');
});

test('the AI cannot loosen a saved component test: its values and mocks stay', async () => {
    await upsert(TITLE_TEST);
    const changed = await upsert({ ...TITLE_TEST, spec: { ...TITLE_TEST.spec, values: { title: 'Other', orders: [] } } });
    assert.match(changed.error, /values/);
    const dropped = await upsert({ ...TITLE_TEST, spec: { ...TITLE_TEST.spec, expect: [TITLE_TEST.spec.expect[1]] } });
    assert.match(dropped.error, /drop or change 1 expectation/);
});

test('the expectations read the text, the calls and the errors of the drawing', () => {
    const d = { text: 'Open orders (2)', calls: ['emit:approve'], errors: [] };
    const r = judgeDrawn(d, [{ path: 'text', op: 'contains', value: 'open ORDERS' }, { path: 'calls', op: 'contains', value: 'emit:approve' }, { path: 'errors', op: 'isEmpty' }, { path: 'text', op: 'notContains', value: 'Closed' }]);
    assert.equal(r.pass, true);
    assert.equal(judgeDrawn(d, [{ path: 'calls', op: 'isEmpty' }]).pass, false);
});

test('a passed component test keeps the bundle it passed on; another bundle with the same tree runs it in the fast round', async () => {
    const { ranOnOtherBundle } = require('../../code/componentImpact.mts');
    const sha = (c) => `sha256:${c.repeat(64)}`;
    appRow.definition = { ...timelineApp(), code: { tree: sha('a'), build: sha('b'), bundle: sha('c') } };
    await upsert(TITLE_TEST);
    const [report] = (await runAll({ tier: 'full' })).tests;
    assert.deepEqual(report.touch, { build: sha('b'), bundle: sha('c') });
    const [row] = await store.listTests('app_1');
    assert.deepEqual(row.touch, { build: sha('b'), bundle: sha('c') }, 'kept with the test');
    assert.equal(ranOnOtherBundle({ bundle: sha('c') }, appRow.definition), true, 'legacy results run once more');
    assert.equal(ranOnOtherBundle(row.touch, { code: { build: sha('d'), bundle: sha('c') } }), true, 'new rules with identical JS');
    assert.equal(ranOnOtherBundle(row.touch, appRow.definition), false, 'the same bundle: not touched by that');
    assert.equal(ranOnOtherBundle(row.touch, { code: { tree: sha('a'), build: sha('d'), bundle: sha('e') } }), true, 'the same tree, another compiler: runs again');
    assert.equal(ranOnOtherBundle(null, appRow.definition), true, 'never passed: runs');
});

test('the fast round runs a component test when the import graph reaches its component, and not otherwise', () => {
    const def = timelineApp([]);
    const imports = {
        'components/OrderTimeline/index.tsx': ['components/OrderTimeline/Row.tsx', 'lib/sum.ts'],
        'components/OrderTimeline/Row.tsx': [],
    };
    assert.deepEqual([...importClosure('components/OrderTimeline/index.tsx', imports)].sort(), ['components/OrderTimeline/Row.tsx', 'components/OrderTimeline/index.tsx', 'lib/sum.ts']);
    const touched = (changed, graph = imports, published = def) => [...componentsTouched({ publishedDef: published, def, changed: new Set(changed), imports: graph })];
    assert.deepEqual(touched(['lib/sum.ts']), ['OrderTimeline'], 'a shared module it imports');
    assert.deepEqual(touched(['lib/other.ts']), [], 'a file it does not import');
    assert.deepEqual(touched([]), [], 'nothing changed');
    assert.deepEqual(touched(['lib/other.ts'], null), ['OrderTimeline'], 'no graph: never left out on a guess');
    assert.deepEqual(touched([], imports, renameCodeProp(def, 'OrderTimeline', 'title', 'heading')), ['OrderTimeline'], 'its declaration changed');
});

test('a red component test holds publishing back under the policy block: the owner alone cannot pass it', async () => {
    const { goLiveGate } = require('../../goLive/gate.mts');
    const { variant, gateWorld, publishThrough, report } = require('../../goLive/goLive.testkit');
    const row = { id: 't_c', name: 'shows its title', kind: 'component', target: { component: 'OrderTimeline' }, revision: 1 };
    const v = variant((d) => { d.actions.act_approve.steps[0].values.status = { kind: 'static', value: 'done' }; });
    const w = gateWorld({ tests: [row], state: { policy: 'block' }, roundResult: { ...report('failed', [{ ...row, status: 'failed' }]), tests: [{ ...row, status: 'failed', part: 'unchanged' }] } });
    assert.equal((await publishThrough(goLiveGate, w, v.def)).status, 202, 'publishing waits for the round');
    await Promise.all(w.rounds);
    const red = await publishThrough(goLiveGate, w, v.def, { acks: ['tests_red'] });
    assert.equal(red.ok, false);
    assert.equal(red.body.code, 'golive.needs_second_person');
    assert.deepEqual(red.body.goLive.missingAcks, ['tests_red']);
});

test('a round of only component tests opens no test copy, and an editor who is not the owner runs it', async () => {
    const EDITOR = 'user_editor';
    let opened = 0;
    const twinDeps = () => {
        const d = deps();
        return { ...d, run: { ...d.run, canWrite: (_app, userId) => userId === OWNER || userId === EDITOR }, twin: async () => { opened += 1; return { unavailable: { code: 'engine', error: 'no copy here' } }; } };
    };
    assert.equal((await upsert(TITLE_TEST)).ok, true);
    const run = await runTests({ appId: 'app_1' }, EDITOR, twinDeps());
    assert.equal(run.verdict, 'passed', JSON.stringify(run).slice(0, 400));
    assert.equal(opened, 0, 'a component test reads nothing of the app, so no test copy is opened');
    assert.equal(drawn.length, 1);
});

test('while code components are off, a component test is not written: not by the tool, the Tests view or an import', async () => {
    const { installTests } = require('../portable.mts');
    process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '0';
    try {
        const refused = await upsert(TITLE_TEST);
        assert.match(refused.error, /Code components in apps is turned off on this server \(STUDIO_APP_CODE_COMPONENTS_ENABLED=0\)/);
        const said = [];
        const portable = { kind: 'component', target: { component: 'OrderTimeline' }, name: 'imported', spec: TITLE_TEST.spec, intent: null, origin: 'ai', revision: 1 };
        assert.equal(await installTests('app_1', [portable], OWNER, store, { orgOf: async () => null, onRefused: (s) => said.push(s) }), 0);
        assert.match(said[0], /turned off/);
        assert.equal((await store.listTests('app_1')).length, 0);
    } finally { process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1'; }
    assert.equal((await upsert(TITLE_TEST)).ok, true, 'on again: written');
});

test('a server without a renderer: the test is infra with the code no_renderer, the report keeps it, and the check says what is missing', async () => {
    const { reportTests } = require('../../goLive/report.mts');
    const { lacksRenderer } = require('../../goLive/roundView.mts');
    const { judge } = require('../../goLive/judge.mts');
    const { NO_RENDERER } = require('../../code/codeRender.mts');
    await upsert(TITLE_TEST);
    _setComponentRenderer(async () => ({ ok: false, code: 'unavailable', missing: true, reason: NO_RENDERER }));
    const [ran] = (await runAll({ tier: 'full' })).tests;
    assert.deepEqual([ran.status, ran.code], ['infra', 'no_renderer']);
    const kept = reportTests([ran], new Map(), new Set());
    assert.equal(kept[0].code, 'no_renderer');
    assert.equal(lacksRenderer(kept), true);
    assert.equal(lacksRenderer(reportTests([{ ...ran, code: 'infra' }], new Map(), new Set())), false, 'a passing hiccup is not named so');
    for (const policy of ['warn', 'block']) {
        const verdict = judge({ policy, exempt: false, contract: [], removed: [], reasons: [], round: { verdict: 'infra', noRenderer: true } });
        const pending = verdict.lines.find((line) => line.code === 'tests_infra');
        assert.equal(pending.need, 'wait', `${policy}: the rule is unchanged, publishing waits`);
        assert.match(pending.text, /no headless screen renderer/);
    }
});

test('a saved interaction runs in its own viewport and fails on a missing target even if the text matches', async () => {
    const journey = [{ fill: 'Find item', value: 'A' }, { click: 'Save A' }, { waitFor: { text: 'Open orders' } }];
    const spec = { ...TITLE_TEST.spec, journey, viewport: 'mobile' };
    const saved = await upsert({ ...TITLE_TEST, spec });
    assert.equal(saved.ok, true);
    assert.equal((await runAll()).verdict, 'passed');
    assert.deepEqual(drawn[0].journey, journey);
    assert.equal(drawn[0].viewport, 'mobile');
    for (const patch of [{ journey: [] }, { viewport: 'desktop' }]) {
        const refused = await upsert({ ...TITLE_TEST, spec: { ...spec, ...patch } });
        assert.match(refused.error, /would change/);
    }
    _setComponentRenderer(async () => ({
        ok: true, text: 'Open orders (1)', calls: [], errors: [], interaction: { index: 1, target: 'Save A' },
    }));
    const [report] = (await runAll({ tier: 'full' })).tests;
    assert.equal(report.status, 'failed');
    assert.deepEqual(report.failures[0].reasonMsg, { key: 'studio_tests.component_step_failed', values: { n: 2, target: 'Save A' } });
});

test('component steps accept bounded labels and values only', async () => {
    for (const journey of [[{ click: ' ' }], [{ click: 'Save', value: 'extra' }], [{ fill: 'Search', value: 'x'.repeat(501) }],
        [{ waitFor: {} }], [{ click: 'a'.repeat(161) }], Array(9).fill({ click: 'A' })]) {
        const result = await upsert({ ...TITLE_TEST, spec: { ...TITLE_TEST.spec, journey } });
        assert.ok(result.error);
    }
    assert.ok((await upsert({ ...TITLE_TEST, spec: { ...TITLE_TEST.spec, viewport: 'big' } })).error);
    assert.equal(drawn.length, 0);
});

test('the sample grid gets declared columns and labels but no data or raw table schema', () => {
    const { sampleColumns } = require('../../code/componentValues.mts');
    const prop = { type: 'binding', shape: { table: 'items' } };
    const table = { key: 'items', fields: [{ key: 'quantity', name: 'In stock', type: 'number', default: 300 }] };
    assert.deepEqual(sampleColumns(prop, { tables: [table] }), [{ key: 'quantity', name: 'In stock', type: 'number' }]);
    assert.equal(sampleColumns(prop, { tables: [{ ...table, layer: 'raw' }] }), undefined);
    assert.deepEqual(sampleColumns({ type: 'binding', shape: { fields: { value: 'number' } } }), [{ key: 'value', name: 'value', type: 'number' }]);
});

test('contains matches a formatted currency label with either kind of non-breaking space', () => {
    const { judgeDrawn } = require('./component.mts');
    const rendered = { text: 'West €\u00a015.150 / Zuid €\u202f22.100', errors: [], calls: [] };
    const check = value => judgeDrawn(rendered, [{ path: 'text', op: 'contains', value }]).pass;
    assert.equal(check('west € 15.150'), true);
    assert.equal(check('Zuid € 22.100'), true);
    assert.equal(check('Zuid € 22.101'), false);
});

test('a component test can select a placement and the fast round notices changes to its local design', async () => {
    const nodeId = 'cmp_a0000001';
    const def = timelineApp([{ id: nodeId }, { id: 'cmp_a0000002' }]);
    def.codeComponents.OrderTimeline.visual = true;
    appRow.definition = def;
    const select = (id) => upsert({ ...TITLE_TEST, spec: { ...TITLE_TEST.spec, nodeId: id } });
    assert.match((await select('missing')).error, /nodeId/);
    const saved = await select(nodeId);
    assert.ok(saved.ok, JSON.stringify(saved));
    const [report] = (await runAll({ tier: 'full' })).tests;
    assert.equal(report.status, 'passed');
    assert.equal(drawn[0].nodeId, nodeId);
    const publishedDef = structuredClone(def);
    def.screens[0].sections[0].children[0].props.design = { heading: { text: 'Custom' } };
    const changed = componentsTouched({ publishedDef, def, changed: new Set(), imports: null });
    assert.deepEqual([...changed], ['OrderTimeline']);
});
