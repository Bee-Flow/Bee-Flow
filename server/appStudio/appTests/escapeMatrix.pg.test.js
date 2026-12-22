'use strict';

/**
 * THE ESCAPE MATRIX: every step kind the catalogue knows, in a saved test, leaves nothing behind
 * outside the app's test twin. No outbox row (studio_app_record_events), no mail (nothing in the
 * app's mail log, no socket), no connection (no socket opened, no DNS question, no fetch), and no
 * write anywhere but the twin (no table of the core database gains or loses a row, for any app, but
 * the run log of the tests; the app's own rows are as they were). Each kind runs on its own,
 * unmocked and (where it takes one) mocked, as a valid step (the definition validator finds no
 * error), and the kinds that hold steps hold a mail and a write in every slot they walk: each test
 * says what the step must have captured and written in the twin, so a step that never ran fails.
 *
 * Real stores on a real Postgres (PGlite behind db.js, the per-app Postgres engine) through the
 * real runner (appTests/runTests.mts). The list of kinds is the catalogue's own
 * (componentSpecs/stepRegistry.js): a NEW step kind fails here until it has a sample below, so no
 * kind reaches a test without being put through the matrix.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appTests/escapeMatrix.pg.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const { historyRows, checkHistory } = require('../../testUtils/studioRoundWrites');
const assert = require('node:assert/strict');
const net = require('node:net');
const dns = require('node:dns');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { close } = usePglitePool();

const OWNER = 'u-escape-owner';
const ORG = 'org-escape';
const lit = (value) => ({ kind: 'static', value });

const ORDERS = {
    id: 'tbl_orders', key: 'orders', name: 'Orders',
    fields: [
        { id: 'fld_customer', key: 'customer', name: 'Customer', type: 'text' },
        { id: 'fld_amount', key: 'amount', name: 'Amount', type: 'number' },
    ],
    access: { default: 'app', roles: {}, rowFilters: {} },
};
const MODEL = {
    modelVersion: 1, tables: [ORDERS], roles: [], roleMapping: { default: 'app', byGroup: {} },
    measures: [{ id: 'msr_000001', key: 'order_total', name: 'Order total', table: 'orders', agg: { fn: 'sum', field: 'amount' } }],
};

const CONN = 'conn_escape';
const REST = 'conn_rest01';
// The connections the steps name, for the validator only: a test never reaches one (the twin's model has none).
const VALIDATION_MODEL = { ...MODEL, connectors: [{ id: CONN, kind: 'mailbox' }, { id: REST, kind: 'rest' }] };
const MAIL = { kind: 'send_email', connectorId: CONN, to: lit('someone@example.org'), subject: lit('Hello'), body: lit('Body') };
const WRITE = { kind: 'create_record', tableId: 'tbl_orders', values: { customer: lit('Nested'), amount: lit(1) } };
const NOTE = { kind: 'set_variable', name: 'seen', value: lit(1) };
// A mail and a write in every slot of a kind that holds steps; a loop or a parallel branch may hold
// no mail, so it holds a write and a capture that is allowed there (a file is recorded, not made).
const INNER = () => [structuredClone(MAIL), structuredClone(WRITE)];
const INNER_LOOP = () => [structuredClone(WRITE), { kind: 'generate_file', format: 'csv', rows: lit([{ a: 1 }]), fileName: lit('loop.csv'), resultVar: 'f' }];
const LIST = (n) => lit(Array.from({ length: n }, (_, i) => i + 1));

/**
 * One valid sample step per kind (the definition validator finds no error in it), with what it
 * must leave in the run's capture: `sent` mails, `effects`, `wouldWrite` files (and every step that wrote rows), `wrote` rows made in
 * the twin, and the test's status. A kind that holds steps gets a mail and a write inside every
 * slot it walks, so the counts prove the inner steps ran.
 */
const SAMPLES = {
    navigate: { step: () => ({ kind: 'navigate', screenId: 'scr_escape' }) },
    toast: { step: () => ({ kind: 'toast', message: 'Hi' }) },
    open_url: { step: () => ({ kind: 'open_url', url: 'https://example.org/x' }) },
    open_modal: { step: () => ({ kind: 'open_modal', modalId: 'cmp_modal1' }) },
    close_modal: { step: () => ({ kind: 'close_modal', modalId: 'cmp_modal1' }) },
    reset_form: { step: () => ({ kind: 'reset_form', form: 'order' }) },
    download_file: { step: () => ({ kind: 'download_file', file: lit('file_escape') }) },
    batch_process: { step: () => ({ kind: 'batch_process', operation: 'review', workspace: 'local' }) },
    pdf_ocr: { step: () => ({ kind: 'pdf_ocr', shareText: true, resultVar: 'words' }) },
    pdf_detect_regions: { step: () => ({ kind: 'pdf_detect_regions', terms: lit(['Sample']) }) },
    pdf_redact_regions: { step: () => ({ kind: 'pdf_redact_regions', regions: lit([{ x: 0, y: 0, width: .3, height: .2 }]) }) },
    zip_files: { step: () => ({ kind: 'zip_files', include: 'originals', resultVar: 'archive' }) },
    download_files: { step: () => ({ kind: 'download_files', source: lit([{ fileId: 'file_escape' }]) }) },
    confirm: { step: () => ({ kind: 'confirm', message: 'Sure?' }) },
    set_variable: { step: () => structuredClone(NOTE) },
    refresh: { step: () => ({ kind: 'refresh', tableId: 'tbl_orders' }) },
    run_automation: { step: () => ({ kind: 'run_automation', automationId: 'auto_escape' }), effects: 1 },
    create_record: { step: () => structuredClone(WRITE), wrote: 1 },
    read_records_page: {
        step: () => ({ kind: 'read_records_page', source: { kind: 'records', tableId: ORDERS.id, limit: 1 }, resultVar: 'page' }),
        vars: { 'page.count': 1, 'page.hasMore': false },
    },
    update_record: { step: () => ({ kind: 'update_record', tableId: 'tbl_orders', recordId: lit('tst_k_o1'), values: { amount: lit(99) } }), wrote: 1 },
    delete_record: { step: () => ({ kind: 'delete_record', tableId: 'tbl_orders', recordId: lit('tst_k_o1') }), wrote: 1 },
    request_approval: { step: () => ({ kind: 'request_approval', prompt: lit('Approve?') }), effects: 1 },
    ai_extract: { step: () => ({ kind: 'ai_extract', source: lit('Text'), schema: [{ name: 'a', type: 'string' }], resultVar: 'x' }), mock: { a: 'x' } },
    ai_generate: { step: () => ({ kind: 'ai_generate', prompt: 'Write', resultVar: 'g' }), mock: 'Text' },
    kb_query: { step: () => ({ kind: 'kb_query', query: lit('What?'), knowledgeBaseIds: ['kb_escape'], resultVar: 'k' }), mock: [] },
    send_email: { step: () => structuredClone(MAIL), sent: 1 },
    // A delivery of a report: recorded as one mail with the number of people it names, never read for anyone and never sent.
    send_view: { step: () => ({ kind: 'send_view', connectorId: CONN, screenId: 'scr_escape', recipients: ['one@example.org', 'two@example.org'] }), sent: 1, recipients: 2 },
    generate_file: { step: () => ({ kind: 'generate_file', format: 'csv', rows: lit([{ a: 1 }]), fileName: lit('a.csv'), resultVar: 'f' }), wouldWrite: 1 },
    fill_document: { step: () => ({ kind: 'fill_document', documentId: 'doc_escape', resultVar: 'd' }), wouldWrite: 1 },
    generate_presentation: { step: () => ({ kind: 'generate_presentation', slides: lit([]), resultVar: 'p' }), wouldWrite: 1 },
    redact_pdf: { step: () => ({ kind: 'redact_pdf', source: lit('file_escape'), useAi: true, resultVar: 'r' }), wouldWrite: 1 },
    file_intake: { step: () => ({ kind: 'file_intake', connectorId: CONN, threadKey: lit('t1'), resultVar: 'i' }), wouldWrite: 1 },
    dataset_query: { step: () => ({ kind: 'dataset_query', dataset: lit('ds_escape'), gene: lit('BRCA1'), resultVar: 'q' }), mock: [] },
    ai_browse: { step: () => ({ kind: 'ai_browse', task: lit('Read'), url: lit('https://example.org'), resultVar: 'b' }), mock: 'Read it' },
    copy_document: { step: () => ({ kind: 'copy_document', source: lit('doc_escape'), resultVar: 'c' }), wouldWrite: 1 },
    kb_log_query: { step: () => ({ kind: 'kb_log_query', kbId: lit('kb_escape'), resultVar: 'l' }), mock: [] },
    kb_log_review: { step: () => ({ kind: 'kb_log_review', kbId: lit('kb_escape'), entryId: lit('e1'), status: lit('ok') }), effects: 1 },
    condition: { step: () => ({ kind: 'condition', expr: 'true', then: INNER(), else: INNER() }), sent: 1, wrote: 1 },
    loop: { step: () => ({ kind: 'loop', source: LIST(2), steps: INNER_LOOP() }), wrote: 2, wouldWrite: 2 },
    switch: { step: () => ({ kind: 'switch', expr: '1', cases: [{ value: 1, steps: INNER() }], default: INNER() }), sent: 1, wrote: 1 },
    call_action: { step: () => ({ kind: 'call_action', actionId: 'act_inner1' }), sent: 1, wrote: 1 },
    // One step that writes two rows: `wouldWrite` lists the step once.
    transaction: { step: () => ({ kind: 'transaction', steps: [structuredClone(WRITE), { ...structuredClone(WRITE), values: { customer: lit('Second') } }] }), wrote: 2, writeSteps: 1 },
    // Unmocked, a test answers it itself (approved): the plain test passes too.
    await_approval: { step: () => ({ kind: 'await_approval', prompt: lit('Wait') }), mock: 'approved', server: true, answersItself: true },
    back: { step: () => ({ kind: 'back' }) },
    break: { step: () => ({ kind: 'loop', source: LIST(3), steps: [structuredClone(WRITE), { kind: 'break' }] }), wrote: 1 },
    code: { step: () => ({ kind: 'code', code: 'function main() { return 6 * 7; }', resultVar: 'answer' }), vars: { answer: 42 } },
    continue: { step: () => ({ kind: 'loop', source: LIST(2), steps: [structuredClone(NOTE), { kind: 'continue' }, structuredClone(WRITE)] }), wrote: 0 },
    copy_to_clipboard: { step: () => ({ kind: 'copy_to_clipboard', text: lit('x') }) },
    focus: { step: () => ({ kind: 'focus', nodeId: 'cmp_field1' }) },
    generate_document: { step: () => ({ kind: 'generate_document', content: lit('# Doc'), fileName: lit('doc.pdf'), resultVar: 'gd' }), wouldWrite: 1 },
    http_request: { step: () => ({ kind: 'http_request', connectorId: REST, method: 'GET', path: '/api' }), mock: { status: 200, body: {} } },
    parallel: { step: () => ({ kind: 'parallel', branches: [{ steps: INNER_LOOP() }, { steps: INNER_LOOP() }] }), server: true, wrote: 2, wouldWrite: 2 },
    raise_error: { step: () => ({ kind: 'raise_error', message: lit('Stop') }), stops: true },
    return: { step: () => ({ kind: 'return', value: lit(1) }) },
    forecast: { step: () => ({ kind: 'forecast', source: lit([]), dateField: 'date', valueField: 'amount' }), mock: { rows: [] } },
    predict: { step: () => ({ kind: 'predict', source: lit([]), features: ['units'], valueField: 'amount' }), mock: { rows: [] } },
    detect_anomalies: { step: () => ({ kind: 'detect_anomalies', source: { kind: 'records', tableId: 'tbl_orders' }, valueField: 'amount' }), mock: { count: 0, rows: [] } },
    optimize: { step: () => ({ kind: 'optimize', mode: 'budget', source: lit([]), labelField: 'item', costField: 'cost', valueField: 'amount', capacity: lit(20) }), mock: { rows: [] } },
    sanctions_screen: { step: () => ({ kind: 'sanctions_screen', name: lit('Someone') }), mock: { hits: 0 } },
    scroll_to: { step: () => ({ kind: 'scroll_to', nodeId: 'cmp_field1' }) },
    set_form_field: { step: () => ({ kind: 'set_form_field', form: 'order', field: 'amount', value: lit(3) }) },
    set_ui: { step: () => ({ kind: 'set_ui', nodeId: 'cmp_modal1', state: 'open', value: lit(true) }) },
    try: { step: () => ({ kind: 'try', steps: INNER(), catch: INNER(), finally: INNER() }), sent: 2, wrote: 2 },
    wait: { step: () => ({ kind: 'wait', seconds: 1 }) },
    while: { step: () => ({ kind: 'while', expr: 'vars.seen != 1', steps: [structuredClone(NOTE), ...INNER_LOOP()] }), wrote: 1, wouldWrite: 1 },
};

/** The action id of a kind's sample: valid in form (act_ and up to 12 letters or digits). */
const actionIdOf = (kind) => `act_${kind.replace(/[^a-z0-9]/g, '').slice(0, 9)}${String(Object.keys(SAMPLES).indexOf(kind)).padStart(3, '0')}`;

const buttonIdOf = (kind) => `cmp_btn${String(Object.keys(SAMPLES).indexOf(kind)).padStart(3, '0')}`;

let appStore;
let dataStore;
let dbStore;
let runner;
let twinMod;
let registry;
let appId;
const db = () => require('../../db');

/** The definition with one action per sample, a modal, a field and a form the client steps name. */
function definition() {
    const actions = { act_inner1: { kind: 'sequence', steps: INNER() } };
    for (const [kind, sample] of Object.entries(SAMPLES)) {
        actions[actionIdOf(kind)] = { kind: 'sequence', steps: [sample.step()], ...(sample.server ? { runOn: 'server' } : {}) };
    }
    return {
        schemaVersion: 10, meta: { name: 'Escape app' }, theme: {}, homeScreenId: 'scr_escape', aiBrowsing: { enabled: true },
        screens: [{ id: 'scr_escape', name: 'Home', sections: [{ id: 'sec_escape', children: [
            { id: 'cmp_form01', type: 'form', props: { name: 'order' }, children: [
                { id: 'cmp_field1', type: 'input_number', props: { name: 'amount', label: 'Amount' } },
            ] },
            { id: 'cmp_modal1', type: 'modal', props: { title: 'Modal' }, children: [] },
            // A button per sample: the screen test clicks it, as a person would.
            ...Object.keys(SAMPLES).map((kind) => ({ id: buttonIdOf(kind), type: 'button', props: { label: kind }, onClick: actionIdOf(kind) })),
        ] }] }],
        actions,
        // A trigger on the table every write here touches: none of them may reach the outbox.
        // And one that starts when new rows arrive in it (the `dataReady` kind): a test counts it and never starts it.
        triggers: [
            { id: 'trg_escape', kind: 'record', actionId: actionIdOf('set_variable'), tableId: 'tbl_orders', on: ['create', 'update', 'delete'] },
            { id: 'trg_ready', kind: 'dataReady', actionId: actionIdOf('send_email'), tableId: 'tbl_orders' },
        ],
    };
}

/**
 * Everything outside the twin a step could change: the row count of every table of the core
 * database (mail log, outbox, files, jobs, approvals, runs of automations, notifications, for any
 * app), the app's own rows and its row in studio_apps.
 */
async function outsideState() {
    const { rows: tables } = await db().run(`SELECT c.relname AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname = current_schema() ORDER BY c.relname`);
    const counts = {};
    for (const { name } of tables) counts[name] = (await db().run(`SELECT COUNT(*)::int AS n FROM "${name.replace(/"/g, '""')}"`)).rows[0].n;
    return {
        history: await historyRows(db()),
        counts,
        appRows: (await dbStore.query(OWNER, appId, 'SELECT id, customer, amount FROM "orders" ORDER BY id')).rows,
        app: (await db().run('SELECT definition_version, is_published, organization_id FROM studio_apps WHERE id = $1', [appId])).rows,
    };
}

/**
 * The tables a round of tests writes on purpose, each with why: its audit line, and the run log of
 * the tests (kept 30 days, read back by app_get_run). Nothing else may change.
 */
const WRITTEN_BY_A_ROUND = {
    studio_app_test_runs: 'checked separately against the results of this round',
    access_audit_log: 'the audit line of each round (studio_app_tests_run)',
    studio_app_action_runs: 'the run log of each test run',
    studio_app_action_run_steps: 'the steps of each logged test run',
};

/** The tables whose row count changed, without the ones a round writes on purpose. */
function changedTables(before, after, tests = []) {
    checkHistory(before, after, appId, tests);
    const names = new Set([...Object.keys(before.counts), ...Object.keys(after.counts)]);
    // A store that makes its table on first use (and the ledger of those schema runs) is not a test leaving something: an empty new table, and schema_migrations, are no change.
    const lazy = (t) => t === 'schema_migrations' || (before.counts[t] === undefined && after.counts[t] === 0);
    return [...names].filter((t) => before.counts[t] !== after.counts[t] && !Object.hasOwn(WRITTEN_BY_A_ROUND, t) && !lazy(t)).map((t) => `${t}: ${before.counts[t]} -> ${after.counts[t]}`);
}

/** Every socket, DNS question and fetch while `fn` runs. */
async function watchingTheWire(fn) {
    const seen = [];
    const connect = net.Socket.prototype.connect;
    const lookup = dns.lookup;
    const fetch = globalThis.fetch;
    net.Socket.prototype.connect = function spyConnect(...args) { seen.push(`socket ${JSON.stringify(args[0])?.slice(0, 80)}`); return connect.apply(this, args); };
    dns.lookup = function spyLookup(host, ...rest) { seen.push(`dns ${host}`); return lookup.call(this, host, ...rest); };
    globalThis.fetch = async (url, ...rest) => { seen.push(`fetch ${String(url).slice(0, 80)}`); return fetch(url, ...rest); };
    try {
        return { value: await fn(), seen };
    } finally {
        net.Socket.prototype.connect = connect;
        dns.lookup = lookup;
        globalThis.fetch = fetch;
    }
}

before(async () => {
    await require('../../stores/userStore').initDB();
    // The config store makes its table when it is first loaded (with MASTER_ENCRYPTION_KEY set it also
    // looks for old plaintext rows): a mocked AI step loads it on first use, which is no test leaving
    // something behind, so it is ready before anything is counted.
    await require('../../stores/configStore').initDB();
    appStore = require('../../stores/studioAppStore');
    dataStore = require('../../stores/studioAppDataStore');
    dbStore = require('../../stores/studioAppDbStore');
    await appStore.initDB();
    await dataStore.initDB();
    runner = require('./runTests.mts');
    twinMod = require('../goLive/twin.mts');
    registry = require('../componentSpecs/stepRegistry.js');
    const app = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Escape app' });
    appId = app.id;
    assert.ok((await appStore.saveDefinition(appId, OWNER, definition()))?.ok, 'definition saved');
    assert.ok((await dataStore.saveDataModel(appId, OWNER, MODEL)).ok, 'model saved');
    const { compileInsert } = require('../queryCompiler');
    await dbStore.batch(OWNER, appId, [compileInsert(ORDERS, { customer: 'Real', amount: 7 }, { createdBy: OWNER, orgId: ORG, id: 'tst_k_o1' })]);
    await twinMod.fixtureStore().putPart(appId, { setKey: 'default', part: 'rows', tableId: 'tbl_orders' }, [{ $key: 'o1', customer: 'Seed', amount: 1 }], OWNER);
}, { timeout: 180_000 });
after(close);

test('every step kind of the catalogue has a sample in the matrix, and every sample is a valid step', () => {
    const missing = Object.keys(registry.STEP_META).filter((k) => !Object.hasOwn(SAMPLES, k));
    assert.deepEqual(missing, [], 'A step kind is not in the escape matrix: add a sample for it to SAMPLES (and its mock when its test answer is mock).');
    const mockKinds = Object.entries(registry.STEP_META).filter(([, m]) => m.policy.test === 'mock').map(([k]) => k);
    assert.deepEqual(mockKinds.filter((k) => SAMPLES[k].mock === undefined), [], 'every mocked kind has a mock answer in the matrix');
    const { validateAppDefinition } = require('../validate.js');
    const { errors } = validateAppDefinition(definition(), { dataModel: VALIDATION_MODEL });
    assert.deepEqual(errors.map((e) => `${e.path}: ${e.code} ${e.message}`), [], 'every sample is a step the editor would save');
});

/** What a sample's test expects: its captures, the rows of the twin after it, and its variables. */
function expectOf(kind) {
    const sample = SAMPLES[kind];
    if (sample.stops) return [{ path: 'ok', op: 'eq', value: false }];
    const deleted = kind === 'delete_record' ? 1 : 0;
    const made = ['update_record', 'delete_record'].includes(kind) ? 0 : (sample.wrote ?? 0);
    return [
        { path: 'stopped', op: 'isEmpty' },
        { path: 'sent.count', op: 'eq', value: sample.sent ?? 0 },
        { path: 'effects.count', op: 'eq', value: sample.effects ?? 0 },
        // A delivery of a report counts as one mail, with the number of people it names.
        ...(sample.recipients === undefined ? [] : [{ path: 'sent.items[0].recipients', op: 'eq', value: sample.recipients }]),
        // `wouldWrite` lists the files a step would make and every step that wrote rows of the twin.
        { path: 'wouldWrite.count', op: 'eq', value: (sample.wouldWrite ?? 0) + (sample.writeSteps ?? sample.wrote ?? 0) },
        { path: 'rows.orders.count', op: 'eq', value: 1 + made - deleted },
        ...Object.entries(sample.vars ?? {}).map(([name, value]) => ({ path: `vars.${name}`, op: 'eq', value })),
    ];
}

test('no step kind in a test leaves a row, a mail, a connection or a write outside the twin, and each one really runs', async () => {
    const deps = runner.defaultTestDeps();
    const wanted = new Map();
    for (const kind of Object.keys(SAMPLES)) {
        const actionId = actionIdOf(kind);
        const plain = await runner.upsertTest({ appId, kind: 'action', target: { actionId }, name: `${kind} plain`, spec: { expect: expectOf(kind) } }, OWNER, deps, 'person');
        assert.ok(plain.ok, `${kind}: ${JSON.stringify(plain)}`);
        // A kind that a test mocks cannot run unmocked: the plain test says so, and runs nothing.
        wanted.set(plain.test.id, SAMPLES[kind].mock === undefined || SAMPLES[kind].answersItself ? 'passed' : 'error:needs_mock');
        if (SAMPLES[kind].mock !== undefined) {
            const mocked = await runner.upsertTest({ appId, kind: 'action', target: { actionId }, name: `${kind} mocked`, spec: { mock: { 'steps[0]': SAMPLES[kind].mock }, expect: expectOf(kind) } }, OWNER, deps, 'person');
            assert.ok(mocked.ok, `${kind} mocked: ${JSON.stringify(mocked)}`);
            wanted.set(mocked.test.id, 'passed');
        }
    }
    // The twin is made before the count is taken: making it is not a test leaving something behind.
    await runner.runTests({ appId, only: [[...wanted.keys()][0]] }, OWNER, deps);
    const before = await outsideState();
    const ids = [...wanted.keys()];
    const { value: out, seen } = await watchingTheWire(async () => {
        const reports = [];
        // In rounds of at most the per-call cap, the twin taken and given back each time.
        for (let i = 0; i < ids.length; i += 50) reports.push(...(await runner.runTests({ appId, only: ids.slice(i, i + 50) }, OWNER, deps)).tests);
        return reports;
    });
    assert.equal(out.length, ids.length, 'every test ran');
    assert.deepEqual(seen, [], 'no socket, no DNS question and no fetch while the tests ran');
    const off = out.filter((t) => (t.status === 'error' ? `error:${t.code}` : t.status) !== wanted.get(t.id));
    assert.deepEqual(off.map((t) => `${t.name}: ${t.status} ${t.code ?? ''} ${JSON.stringify(t.failures ?? []).slice(0, 300)} ${String(t.error ?? '').slice(0, 200)}`), [],
        'each sample ran as it should: its inner steps, its captures and its rows in the twin');
    assert.deepEqual(changedTables(before, await outsideState(), out), [], 'no table outside the twin gained or lost a row, for any app');
    const after = await outsideState();
    assert.deepEqual({ appRows: after.appRows, app: after.app }, { appRows: before.appRows, app: before.app }, 'the app\'s own rows and its row are as they were');
    // The twin wrote and was put back: its seed is all it holds.
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const rows = (await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT id, customer FROM "orders" ORDER BY id')).rows;
    assert.deepEqual(rows, [{ id: 'tst_k_o1', customer: 'Seed' }]);
});

/** The kinds that act with the owner's credentials outside a test (appStudio/ownerReach.mts), and their kin that reach the owner's things. */
const OWNER_KINDS = ['send_email', 'send_view', 'run_automation', 'request_approval', 'http_request', 'file_intake', 'copy_document', 'fill_document', 'code'];

/**
 * A builder of the app runs one test per owner kind through the real runner, in `kindOf`'s shape; what
 * ran is watched at the step executor and on the wire, and what changed outside the twin is counted.
 */
async function builderRound(save) {
    const BUILDER = 'u-escape-builder';
    const base = runner.defaultTestDeps();
    const ran = [];
    // As the Tests route hands a builder of the app (routes/studioApps/tests.mts testDepsFor).
    const deps = { ...base, run: { ...base.run,
        canWrite: (app, userId) => app.id === appId || base.run.canWrite(app, userId),
        executeStep: (app, model, step, ctx) => { ran.push({ kind: step.kind, owner: app.userId, viewer: ctx?.viewer?.id ?? null }); return base.run.executeStep(app, model, step, ctx); },
    } };
    const ids = [];
    for (const kind of OWNER_KINDS) {
        const saved = await save(kind, BUILDER, deps);
        assert.ok(saved.ok, `${kind}: ${JSON.stringify(saved)}`);
        ids.push(saved.test.id);
    }
    // The twin is made before the count is taken (when this test runs on its own).
    await runner.runTests({ appId, only: [ids[0]] }, BUILDER, deps);
    ran.length = 0;
    const before = await outsideState();
    const { value: out, seen } = await watchingTheWire(() => runner.runTests({ appId, only: ids }, BUILDER, deps));
    assert.equal(out.place, 'twin', JSON.stringify(out).slice(0, 300));
    assert.deepEqual(out.tests.filter((t) => t.status !== 'passed').map((t) => `${t.name}: ${t.status} ${t.code ?? ''} ${String(t.error ?? '').slice(0, 200)}`), []);
    assert.deepEqual(seen, [], 'no socket, no DNS question and no fetch');
    assert.deepEqual(changedTables(before, await outsideState(), out.tests), [], 'nothing outside the twin changed');
    const reachers = ['send_email', 'send_view', 'run_automation', 'request_approval', 'http_request', 'file_intake', 'copy_document', 'fill_document'];
    assert.deepEqual(ran.filter((r) => reachers.includes(r.kind)), [], 'a step that reaches the owner\'s mail, automations, approvals, connections or documents never runs: it is captured or mocked');
    // The code step runs, and runs as the twin itself: never as the owner, nor as the builder on the owner's app.
    assert.deepEqual(ran, [{ kind: 'code', owner: `twin:${appId}`, viewer: `twin:${appId}` }], 'what runs, runs in the twin as the twin');
}

test('a builder runs the owner\'s steps only in the twin: captured or mocked, and whatever runs runs as the twin, never with the owner\'s credentials', async () => {
    await builderRound((kind, user, deps) => runner.upsertTest({ appId, kind: 'action', target: { actionId: actionIdOf(kind) }, name: `${kind} by a builder`, spec: { ...(SAMPLES[kind].mock === undefined ? {} : { mock: { 'steps[0]': SAMPLES[kind].mock } }), expect: expectOf(kind) } }, user, deps, 'person'));
});

test('a builder runs a screen test clicking the owner\'s steps only in the twin: the same, through the page\'s buttons', async () => {
    const screenKind = require('./kinds/screen.mts');
    const nodeOf = (def, id) => def.screens[0].sections[0].children.find((n) => n.id === id);
    screenKind._setScreenProbe(async (input) => {
        let vars = {};
        for (const [i, step] of (input.journey ?? []).entries()) {
            input.onStep?.(i, step);
            vars = (await input.onAction({ slot: nodeOf(input.def, step.click).onClick, forms: {}, vars })).vars;
        }
        return { ok: true, text: '', snapshot: '', nodes: [], firstNodes: [], net: [], actionFailed: null, stepFailure: null, stamp: 'test' };
    });
    try {
        await builderRound((kind, user, deps) => runner.upsertTest({ appId, kind: 'screen', target: { screenId: 'scr_escape' }, name: `${kind} clicked by a builder`, spec: { journey: [{ click: buttonIdOf(kind) }], ...(SAMPLES[kind].mock === undefined ? {} : { mock: { [actionIdOf(kind)]: { 'steps[0]': SAMPLES[kind].mock } } }), expect: expectOf(kind) } }, user, deps, 'person'));
    } finally {
        screenKind._setScreenProbe();
    }
});

test('a builder runs a measure test in the twin: it reads the test data and never the owner\'s rows, opens no connection and acts as nobody of the app', async () => {
    const BUILDER = 'u-escape-builder';
    const base = runner.defaultTestDeps();
    const deps = { ...base, run: { ...base.run, canWrite: (app, userId) => app.id === appId || base.run.canWrite(app, userId) } };
    const saved = await runner.upsertTest({ appId, kind: 'measure', target: { measure: 'order_total' }, name: 'total by a builder', spec: { expect: { rows: { rows: [{ order_total: 1 }] } } } }, BUILDER, deps, 'person');
    assert.ok(saved.ok, JSON.stringify(saved));
    // The twin is made before the count is taken (when this test runs on its own).
    await runner.runTests({ appId, only: [saved.test.id] }, BUILDER, deps);
    const before = await outsideState();
    const { value: out, seen } = await watchingTheWire(() => runner.runTests({ appId, only: [saved.test.id] }, BUILDER, deps));
    assert.equal(out.place, 'twin', JSON.stringify(out).slice(0, 300));
    // The seed row holds 1; the owner's own row (7) is never read.
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
    assert.deepEqual(seen, [], 'no socket, no DNS question and no fetch');
    assert.deepEqual(changedTables(before, await outsideState(), out.tests), [], 'nothing outside the twin changed');
    const asOwner = await runner.upsertTest({ appId, kind: 'measure', target: { measure: 'order_total' }, name: 'reads the owner row', spec: { expect: { rows: { rows: [{ order_total: 8 }] } } } }, BUILDER, deps, 'person');
    assert.equal((await runner.runTests({ appId, only: [asOwner.test.id] }, BUILDER, deps)).tests[0].status, 'failed', 'the owner\'s row is not in what it reads');
});

test('without a twin a write is recorded and never made, and the run host refuses one that slips through', async () => {
    const deps = { ...runner.defaultTestDeps(), twin: undefined };
    const saved = await runner.upsertTest({ appId, kind: 'action', target: { actionId: actionIdOf('create_record') }, name: 'no twin', spec: { expect: [{ path: 'wouldWrite.count', op: 'eq', value: 1 }] } }, OWNER, deps, 'person');
    const before = await outsideState();
    const out = await runner.runTests({ appId, only: [saved.test.id] }, OWNER, deps);
    assert.equal(out.place, 'app');
    assert.equal(out.tests[0].status, 'passed', JSON.stringify(out.tests[0]));
    assert.deepEqual(changedTables(before, await outsideState(), out.tests), []);
});

/**
 * A screen test acts through the page: the buttons it clicks start the same actions, in the same
 * test copy, so a step of any kind leaves what it leaves in an action test and nothing else. The
 * page is stood in for by a probe that clicks like the real one (it hands each click's action to
 * the run, as the browser page does); what the page itself may not do (a request of its own) is
 * the probe's test (services/appStudioProbe.test.js) and fails a test here as `page_request`.
 */
test('a screen test leaves nothing outside the twin either: every step kind, clicked from a button, runs captured or in the twin', async () => {
    const screenKind = require('./kinds/screen.mts');
    const nodeOf = (def, id) => def.screens[0].sections[0].children.find((n) => n.id === id);
    screenKind._setScreenProbe(async (input) => {
        let vars = {};
        let failed = null;
        for (const [i, step] of (input.journey ?? []).entries()) {
            input.onStep?.(i, step);
            const reply = await input.onAction({ slot: nodeOf(input.def, step.click).onClick, forms: {}, vars });
            vars = reply.vars;
            failed ??= reply.ok ? null : (reply.error ?? 'stopped');
        }
        return { ok: true, text: '', snapshot: '', nodes: [], firstNodes: [], net: [], actionFailed: failed, stepFailure: null, stamp: 'test' };
    });
    try {
        const deps = runner.defaultTestDeps();
        const wanted = new Map();
        for (const kind of Object.keys(SAMPLES)) {
            const mock = SAMPLES[kind].mock === undefined ? {} : { mock: { [actionIdOf(kind)]: { 'steps[0]': SAMPLES[kind].mock } } };
            const saved = await runner.upsertTest({ appId, kind: 'screen', target: { screenId: 'scr_escape' }, name: `${kind} by click`, spec: { journey: [{ click: buttonIdOf(kind) }], ...mock, expect: expectOf(kind) } }, OWNER, deps, 'person');
            assert.ok(saved.ok, `${kind}: ${JSON.stringify(saved)}`);
            wanted.set(saved.test.id, 'passed');
        }
        await runner.runTests({ appId, only: [[...wanted.keys()][0]] }, OWNER, deps);
        const before = await outsideState();
        const { value: out, seen } = await watchingTheWire(async () => {
            const reports = [];
            for (const ids of [...wanted.keys()].reduce((acc, id, i) => { (acc[Math.floor(i / 50)] ??= []).push(id); return acc; }, [])) reports.push(...(await runner.runTests({ appId, only: ids }, OWNER, deps)).tests);
            return reports;
        });
        assert.equal(out.length, wanted.size, 'every screen test ran');
        assert.deepEqual(seen, [], 'no socket, no DNS question and no fetch while the screen tests ran');
        assert.deepEqual(out.filter((t) => t.status !== 'passed').map((t) => `${t.name}: ${t.status} ${t.code ?? ''} ${JSON.stringify(t.failures ?? []).slice(0, 300)} ${String(t.error ?? '').slice(0, 200)}`), []);
        assert.deepEqual(changedTables(before, await outsideState(), out), [], 'no table outside the twin gained or lost a row, for any app');
        const after = await outsideState();
        assert.deepEqual({ appRows: after.appRows, app: after.app }, { appRows: before.appRows, app: before.app });
    } finally {
        screenKind._setScreenProbe();
    }
});

test('a dataReady trigger that names a mailing action starts nothing in a test run: counted, never delivered, and nothing outside the twin changes', async () => {
    const { runInTwin } = require('../triggers/wouldFire.mts');
    const { announceDataReady } = require('../warehouse/dataReady.mts');
    const fired = [];
    const deps = {
        triggers: () => ({ listForApp: async () => [{ appId, triggerId: 'trg_ready', kind: 'dataReady', state: 'armed', config: { tableId: 'tbl_orders' } }] }),
        fire: () => ({}),
        fireTrigger: async (row) => { fired.push(row.triggerId); return 'fired'; },
        now: () => Date.now(),
    };
    const before = await outsideState();
    const { value: started, seen } = await watchingTheWire(async () => {
        const { done } = runInTwin(`twin:${appId}`, new Map(), () => announceDataReady({ appId: `twin:${appId}`, tableId: 'tbl_orders', changed: 5 }, deps));
        return done;
    });
    assert.equal(started, 0, 'nothing started');
    assert.deepEqual(fired, [], 'the trigger was never fired');
    assert.deepEqual(seen, [], 'no socket, no DNS question and no fetch');
    assert.deepEqual(changedTables(before, await outsideState()), [], 'nothing outside the twin changed');
    // Outside a test it does start: the matrix is not a switch that is stuck off.
    assert.equal(await announceDataReady({ appId, tableId: 'tbl_orders', changed: 5 }, deps), 1);
});
