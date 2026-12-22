'use strict';

/**
 * The tests of an app end to end: the real walker, host, mocks, expectations, test world and the
 * real store on PGlite; only the app lookup, the executor and the audit are injected.
 *
 * Run: cd server && node --test appStudio/appTests/runTests.test.js
 */

// The runner uses injected services and PGlite. Keep the application’s Redis clients out of this test process.
delete process.env.REDIS_URL;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { pgliteDb } = require('../../testUtils/pgliteDb');
const { makeTestStore } = require('../../stores/studioApp/tests.mts');
const { saveTest, upsertTest, listTests, runTests, confirmTest, removeTest, readTest, verdictOf, emptyNote } = require('./runTests.mts');
const { resetRunWindows, takeRunBudget } = require('../mcpRunAction.mts');
const { prepareProposal, applyProposal, proposeOverMcp } = require('./proposals.mts');
const { repairTestData } = require('./repairTestData.mts');
const { STUDIO_TOOLS } = require('../mcpStudioTools.js');

const OWNER = 'user_owner';
const EDITOR = 'user_editor';

const { pg, db } = pgliteDb();
let maxRevisions = 50;
const store = makeTestStore(db, { revisionsMax: () => maxRevisions });

let appRow;
let executed;
let audits;
let budgetCalls;
let limits;
let executeStep;

function deps() {
    return {
        run: {
            getApp: async (id) => (id === appRow.id ? appRow : null),
            canWrite: (_app, userId) => userId === OWNER || userId === EDITOR,
            getDataModel: async () => ({ model: { tables: [] } }),
            executeStep: async (app, model, step, ctx) => {
                executed.push({ step, ctx });
                return executeStep(app, model, step, ctx);
            },
            evaluate: (expr, scope) => require('../../shared/expr/index.mjs').tryEvaluate(expr, scope)?.value,
            buildScope: (ctx) => require('../actionExecutor/shared').buildServerScope(ctx),
            resolveBinding: (b, ctx, scope) => require('../actionExecutor/shared').resolveBinding(b, ctx, scope),
            readData: async () => null,
            takeBudget: (userId, now) => { budgetCalls += 1; return takeRunBudget(userId, now, 10); },
            audit: async () => {},
            log: { warn() {} },
            now: () => Date.now(),
            limits: () => limits,
        },
        store: () => store,
        audit: async (event, entry) => { audits.push({ event, entry }); },
    };
}

const EXTRACT_ACTION = (field = 'customer') => ({ kind: 'sequence', steps: [
    { kind: 'ai_extract', source: { kind: 'field', name: 'file' }, schema: [{ name: field, type: 'string' }], resultVar: 'ex' },
    { kind: 'set_variable', name: 'who', value: { kind: 'formula', expr: 'vars.ex.rows[0].customer' } },
] });
const CUSTOMER_TEST = {
    actionId: 'act_intake', name: 'customer is read',
    mock: { 'steps[0]': { rows: [{ customer: 'ACME' }] } },
    expect: [{ path: 'vars.who', op: 'is', value: 'ACME' }],
};

const save = (args, userId = OWNER) => saveTest({ appId: 'app_1', ...args }, userId, deps());
const upsert = (args, userId = OWNER, actor = 'ai') => upsertTest({ appId: 'app_1', ...args }, userId, deps(), actor);
const runAll = (args = {}, userId = OWNER) => runTests({ appId: 'app_1', ...args }, userId, deps());
const setActions = (actions) => { appRow.definition = { actions }; appRow.definitionVersion += 1; };

/** A template literal of schema.js by its constant name. */
function shipped(name) {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'stores', 'studioApp', 'schema.js'), 'utf8');
    return new RegExp(`const ${name} = \`([\\s\\S]*?)\`;`).exec(source)[1];
}

before(async () => {
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL)');
    await pg.exec(shipped('APP_TESTS_DDL'));
    await pg.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_1', $1), ('app_2', $1)", [OWNER]);
});
after(async () => { await pg.close(); });

beforeEach(async () => {
    await pg.query('DELETE FROM studio_app_tests');
    appRow = { id: 'app_1', userId: OWNER, name: 'Desk', organizationId: 'org_1', definition: { actions: { act_intake: EXTRACT_ACTION() } }, definitionVersion: 1 };
    executed = []; audits = []; budgetCalls = 0; maxRevisions = 50;
    limits = { perMinute: 10, budgetMs: 60_000, maxExecuted: 500 };
    executeStep = async () => ({ ok: true, result: { ran: true } });
    resetRunWindows();
});

test('a saved test with a mock fails when a schema change empties the expected field', async () => {
    const saved = await save(CUSTOMER_TEST);
    assert.equal(saved.ok, true);
    assert.equal(saved.saved, 'created');
    assert.deepEqual(saved.test.mockPaths, ['steps[0]']);
    assert.deepEqual(saved.hints, []);
    assert.equal(saved.test.origin, 'ai');
    assert.equal(saved.test.coverage, 'unconfirmed');

    const green = await runAll();
    assert.equal(green.ok, true);
    assert.equal(green.verdict, 'passed');
    assert.equal(green.tests[0].status, 'passed');
    assert.equal(green.tests[0].free, true);
    assert.equal(executed.length, 0, 'the mocked AI step never reached the executor');

    setActions({ act_intake: EXTRACT_ACTION('client') });
    const red = await runAll();
    assert.equal(red.ok, false);
    assert.equal(red.verdict, 'failed');
    assert.equal(red.definitionVersion, 2);
    const [t] = red.tests;
    assert.equal(t.status, 'failed');
    assert.equal(t.wasStatus, 'passed');
    assert.deepEqual(t.failures, [{ path: 'vars.who', op: 'is', expected: 'ACME', actual: null, pass: false }]);
    assert.ok(t.steps.some((s) => s.path === 'steps[0]' && s.mocked === true), 'a failing test carries its steps');
    assert.match(red.failures[0].explain, /vars\.who is null; the test expects is "ACME"/);
    assert.deepEqual(red.parts.action, { verdict: 'failed', total: 1, passed: 0, failed: 1, error: 0, infra: 0, notRun: 0 });
});

test('a test that needs the copy never passes against the owner or an empty capture', async () => {
    for (const [name, spec] of Object.entries({
        rows: { expect: [{ path: 'rows.orders.count', op: 'isEmpty' }] },
        fired: { expect: [{ path: 'fired.count', op: 'eq', value: 0 }] },
        given: { given: { orders: [{ price: 42 }] } },
        ref: { scope: { form: { order: { $ref: 'orders.one' } } } },
    })) {
        const saved = await upsert({ kind: 'action', target: { actionId: CUSTOMER_TEST.actionId }, name,
            spec: { expect: CUSTOMER_TEST.expect, mock: CUSTOMER_TEST.mock, ...spec } });
        assert.ok(saved.ok, JSON.stringify(saved));
    }
    const report = await runAll();
    assert.deepEqual(report.tests.map(t => [t.status, t.code]), Array(4).fill(['error', 'needs_twin']));
    assert.equal(executed.length, 0);
});

test('an assistant may extend a check, never change the persona, seed rows or access filter it examined', async () => {
    const as = 'persona:clerk';
    const probe = { as, table: 'orders', read: { count: 1, where: { status: 'new' } } };
    const access = probes => upsert({ kind: 'access', name: 'Clerk reads new orders', target: {}, spec: { probes } });
    const base = { mock: CUSTOMER_TEST.mock, expect: CUSTOMER_TEST.expect, as, given: { orders: [{ price: 42 }] } };
    const action = spec => upsert({ kind: 'action', name: 'Clerk sees order', target: { actionId: CUSTOMER_TEST.actionId }, spec });
    assert.ok((await action(base)).ok);
    assert.match((await action({ ...base, as: 'persona:manager' })).error, /\bas\b/);
    assert.match((await action({ ...base, given: {} })).error, /given/);
    assert.ok((await access([probe])).ok);
    assert.match((await access([{ ...probe, read: { count: 1 } }])).error, /probes/);
    assert.match((await access([{ ...probe, table: 'payments' }])).error, /probes/);
    assert.ok((await access([probe, { ...probe, table: 'payments' }])).ok);
});

test('a prompt placeholder removed makes an expectation on the filled-in prompt fail', async () => {
    const action = (prompt) => ({ kind: 'sequence', steps: [{ kind: 'ai_generate', prompt, resultVar: 'summary' }] });
    setActions({ act_sum: action('Summarise {{vars.ticket}}') });
    await save({
        actionId: 'act_sum', name: 'prompt names the ticket', scope: { vars: { ticket: 'T-1' } },
        mock: { 'steps[0]': 'A summary' },
        expect: [{ path: 'steps[0].prompt', op: 'contains', value: 'T-1' }, { path: 'vars.summary.text', op: 'is', value: 'A summary' }],
    });
    assert.equal((await runAll()).tests[0].status, 'passed');
    setActions({ act_sum: action('Summarise the ticket') });
    const red = await runAll();
    assert.equal(red.tests[0].status, 'failed');
    assert.deepEqual(red.tests[0].failures.map((f) => [f.path, f.actual]), [['steps[0].prompt', 'Summarise the ticket']]);
});

test('save replaces by action and name with a new revision; the AI cannot remove a test', async () => {
    assert.equal((await save(CUSTOMER_TEST)).saved, 'created');
    const again = await save({ ...CUSTOMER_TEST, expect: [...CUSTOMER_TEST.expect, { path: 'vars.who', op: 'isNotEmpty' }] });
    assert.equal(again.saved, 'updated');
    assert.equal(again.total, 1);
    assert.equal(again.test.revision, 2);
    const removed = await save({ actionId: 'act_intake', name: 'customer is read', remove: true });
    assert.match(removed.error, /removed by a person, in the Tests tab/);
    assert.equal((await listTests({ appId: 'app_1' }, OWNER, deps())).tests.length, 1);
});

test('the AI may add expectations, never drop or change one; a person may', async () => {
    const two = [...CUSTOMER_TEST.expect, { path: 'ok', op: 'is', value: true }];
    await save({ ...CUSTOMER_TEST, expect: two });
    const changed = await save({ ...CUSTOMER_TEST, expect: [{ path: 'vars.who', op: 'is', value: 'Other' }, two[1]] });
    assert.match(changed.error, /drop or change 1 expectation\(s\) of the saved test "customer is read" \(vars\.who\)/);
    assert.match(changed._fixHint, /app_propose_expectation/);
    const dropped = await upsert({ kind: 'action', target: { actionId: 'act_intake' }, name: 'customer is read', mock: CUSTOMER_TEST.mock, expect: [two[1]] });
    assert.match(dropped.error, /drop or change/);
    const added = await save({ ...CUSTOMER_TEST, expect: [...two, { path: 'vars.who', op: 'isNotEmpty' }] });
    assert.equal(added.saved, 'updated');
    const byPerson = await upsert({ kind: 'action', target: { actionId: 'act_intake' }, name: 'customer is read', mock: CUSTOMER_TEST.mock, expect: [{ path: 'ok', op: 'is', value: true }] }, OWNER, 'person');
    assert.equal(byPerson.ok, true);
    assert.equal(byPerson.test.coverage, 'smoke', 'a test that only checks ok is a smoke test');
});

test('the AI cannot loosen a saved test through its scope, its mock answers or a confirmed intent; a person can', async () => {
    const ASK = { kind: 'await_approval', prompt: { kind: 'static', value: 'OK?' }, resultVar: 'approval' };
    setActions({ act_intake: { kind: 'sequence', steps: [...EXTRACT_ACTION().steps, ASK] } });
    const base = { ...CUSTOMER_TEST, scope: { vars: { region: 'north' } } };
    const first = await save(base);
    assert.equal(first.ok, true, first.error);
    const refused = async (args, part) => {
        const out = await save(args);
        assert.match(out.error ?? '', /would change what the saved test "customer is read" runs with/, JSON.stringify(out));
        assert.match(out.error, part);
        assert.match(out._fixHint, /Tests tab/);
    };
    await refused({ ...base, scope: { vars: { region: 'south' } } }, /scope/);
    await refused({ ...base, scope: {} }, /scope/);
    await refused({ ...base, mock: { 'steps[0]': { rows: [{ customer: 'Other' }] } } }, /mock steps\[0\] \(changed\)/);
    await refused({ ...base, mock: { 'steps[2]': 'rejected' } }, /mock steps\[0\] \(dropped\)/);
    await refused({ ...base, mock: { ...base.mock, 'steps[2]': 'rejected' } }, /mock steps\[2\] \(an approval's answer\)/);

    const confirmed = await confirmTest('app_1', first.test.id, 'Reads the customer from the intake file.', OWNER, deps());
    assert.equal(confirmed.test.confirmed, true);
    await refused({ ...base, intent: 'Anything goes.' }, /the confirmed intent/);
    let list = await listTests({ appId: 'app_1' }, OWNER, deps());
    assert.equal(list.tests[0].confirmed, true, 'the confirmation stays');
    assert.equal(list.tests[0].revision, 2, 'nothing was written');

    const added = await save({ ...base, intent: 'Reads the customer from the intake file.', expect: [...base.expect, { path: 'ok', op: 'is', value: true }] });
    assert.equal(added.saved, 'updated', 'the same intent and an added expectation are fine');
    assert.equal(added.test.confirmed, true);

    const byPerson = await upsert({ kind: 'action', target: { actionId: 'act_intake' }, name: 'customer is read', intent: 'Rejected requests stop.',
        scope: {}, mock: { 'steps[0]': { rows: [{ customer: 'Other' }] }, 'steps[2]': 'rejected' }, expect: [{ path: 'ok', op: 'is', value: true }] }, OWNER, 'person');
    assert.equal(byPerson.ok, true, byPerson.error);
    list = await listTests({ appId: 'app_1' }, OWNER, deps());
    assert.equal(list.tests[0].confirmed, false, 'a person\'s new sentence waits for a confirmation again');
});

test('the AI may add a mock of a step that had none', async () => {
    setActions({ act_two: { kind: 'sequence', steps: [EXTRACT_ACTION().steps[0], { kind: 'ai_generate', prompt: 'Hi', resultVar: 'g' }] } });
    const spec = { actionId: 'act_two', name: 'two steps', mock: { 'steps[0]': { rows: [] } }, expect: [{ path: 'ok', op: 'is', value: true }] };
    assert.equal((await save(spec)).ok, true);
    const more = await save({ ...spec, mock: { ...spec.mock, 'steps[1]': 'Hello' } });
    assert.equal(more.saved, 'updated', JSON.stringify(more));
});

test('only a confirmed intent counts as coverage; a characterisation test says so', async () => {
    const char = await upsert({ ...CUSTOMER_TEST, name: 'as it is today', characterise: true });
    assert.equal(char.test.coverage, 'characterisation');
    assert.match(char.test.coverageLabel, /current behaviour, not confirmed/);
    const plain = await save(CUSTOMER_TEST);
    let list = await listTests({ appId: 'app_1' }, OWNER, deps());
    assert.deepEqual(list.coverage.actions.uncovered, ['act_intake']);
    const confirmed = await confirmTest('app_1', plain.test.id, 'Reads the customer from the intake file.', OWNER, deps());
    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.test.coverage, 'confirmed');
    list = await listTests({ appId: 'app_1' }, OWNER, deps());
    assert.deepEqual(list.coverage.actions.uncovered, []);
    assert.match((await confirmTest('app_1', char.test.id, '', OWNER, deps())).error, /needs one sentence/);
    const detail = await readTest('app_1', plain.test.id, OWNER, deps());
    assert.equal(detail.revisions.length, 2, 'the confirmed sentence is a revision of its own');
    assert.deepEqual(detail.test.spec.expect, CUSTOMER_TEST.expect);
    assert.equal((await removeTest('app_1', plain.test.id, OWNER, deps())).removed, true);
    assert.equal((await removeTest('app_1', plain.test.id, OWNER, deps())).status, 404);
    assert.deepEqual(audits.map((a) => a.event), ['studio_app_test_saved', 'studio_app_test_saved', 'studio_app_test_confirmed', 'studio_app_test_removed']);
});

test('without a test copy an editor may save a test but not run it; a stranger may do neither', async () => {
    assert.equal((await save(CUSTOMER_TEST, EDITOR)).ok, true);
    // These deps have no twin: a run would act as the owner on the app itself, so only the owner runs.
    const run = await runAll({}, EDITOR);
    assert.equal(run.code, 'owner_only');
    assert.match(run.error, /Only the owner runs the tests of this app on this server/);
    assert.match((await save(CUSTOMER_TEST, 'stranger')).error, /not found, or this user cannot edit it/);
    assert.match((await runAll({}, 'stranger')).error, /not found/);
});

test('a test of a deleted action, or with a stale mock path, reports error with a fix hint', async () => {
    await save(CUSTOMER_TEST);
    setActions({ act_intake: { kind: 'sequence', steps: [{ kind: 'toast' }, { kind: 'ai_extract', schema: [{ name: 'customer' }] }] } });
    const stale = await runAll();
    assert.equal(stale.tests[0].status, 'error');
    assert.equal(stale.tests[0].code, 'stale');
    assert.match(stale.tests[0].error, /no longer fits the app: .*not an AI or read step/);
    assert.match(stale.tests[0]._fixHint, /steps\[1\] \(ai_extract\)/);
    setActions({});
    const gone = await runAll();
    assert.equal(gone.tests[0].status, 'error');
    assert.match(gone.tests[0].error, /no action "act_intake"/);
    assert.equal(gone.tests[0].wasStatus, 'error', 'the error status was written back');
    assert.equal(gone.summary.error, 1);
    assert.equal(gone.failures[0].code, 'stale');
});

test('save refuses a test for an unknown action, a bad expectation, or a stale mock key', async () => {
    assert.match((await save({ ...CUSTOMER_TEST, actionId: 'act_nope' })).error, /no action "act_nope"/);
    assert.match((await save({ ...CUSTOMER_TEST, expect: [{ path: 'steps[5].status', op: 'is', value: 'ok' }] })).error, /starts with neither/);
    assert.match((await save({ ...CUSTOMER_TEST, mock: { 'steps[1]': 'x' } })).error, /not an AI or read step/);
    assert.match((await save({ ...CUSTOMER_TEST, actionId: '../x' })).error, /actionId/);
});

test('the tests-per-app cap is named; replacing an existing test is still allowed at the cap', async () => {
    limits = { ...limits, testsPerApp: 1 };
    await save(CUSTOMER_TEST);
    const over = await save({ ...CUSTOMER_TEST, name: 'second' });
    assert.match(over.error, /already has 1 tests.*STUDIO_APP_TESTS_MAX=1/);
    assert.equal((await save({ ...CUSTOMER_TEST, expect: [...CUSTOMER_TEST.expect, { path: 'ok', op: 'is', value: true }] })).saved, 'updated');
});

test('an unmocked AI step is hinted at save and ends in error needs_mock: a test never calls a model', async () => {
    await save(CUSTOMER_TEST);
    await runAll();
    assert.equal(budgetCalls, 0, 'fully mocked: free');
    const unmocked = await save({ actionId: 'act_intake', name: 'real model', expect: [{ path: 'ok', op: 'is', value: true }] });
    assert.match(unmocked.hints[0], /steps\[0\] \(ai_extract\) is not mocked/);
    const run = await runAll({ only: ['real model'] });
    assert.equal(run.tests.length, 1);
    assert.equal(run.tests[0].status, 'error');
    assert.equal(run.tests[0].code, 'needs_mock');
    assert.match(run.tests[0].error, /steps\[0\] \(ai_extract\) needs a mocked answer/);
    assert.equal(executed.length, 0, 'the executor was never reached');
    assert.equal(budgetCalls, 0);
});

test('a missing twin or file submission cannot satisfy a negative expectation or a handled failure', async () => {
    const page = { kind: 'read_records_page', source: { kind: 'records', tableId: 'tbl_items' }, resultVar: 'page' };
    const files = { kind: 'transaction', prepareFiles: true, idempotencyKey: { kind: 'static', value: 'sample' }, steps: [
        { kind: 'generate_document', content: { kind: 'static', value: 'Sample' }, resultVar: 'report' },
        { kind: 'create_record', tableId: 'tbl_items', values: { report: { kind: 'formula', expr: 'vars.report' } } },
    ] };
    const onError = { steps: [{ kind: 'set_variable', name: 'handled', value: { kind: 'static', value: true } }] };
    const cases = { page: [page, 'not_in_twin'], files: [files, 'transaction_requires_files'] };
    for (const [name, [step, code]] of Object.entries(cases)) {
        for (const handled of [false, true]) {
            setActions({ act_run: { kind: 'sequence', steps: [handled ? { ...step, onError } : step] } });
            const testName = name + (handled ? ' handled' : ' refused');
            const saved = await save({ actionId: 'act_run', name: testName, expect: [{ path: 'ok', op: 'is', value: handled }] });
            assert.equal(saved.ok, true, saved.error);
            const run = await runAll({ only: [testName] });
            assert.equal(run.tests[0].status, 'error', JSON.stringify(run.tests[0]));
            assert.equal(run.tests[0].code, code);
        }
    }
    assert.equal(executed.length, 0);
    assert.equal(budgetCalls, 0);
});

test('a GET http_request without a mock is error needs_mock; with a mock it answers', async () => {
    setActions({ act_fetch: { kind: 'sequence', steps: [
        { kind: 'http_request', method: 'GET', url: { kind: 'static', value: 'https://example.test/rates' }, resultVar: 'res' },
    ] } });
    await save({ actionId: 'act_fetch', name: 'reads the rates', expect: [{ path: 'vars.res.body.rate', op: 'is', value: 2 }] });
    const red = await runAll();
    assert.equal(red.tests[0].status, 'error');
    assert.equal(red.tests[0].code, 'needs_mock');
    assert.match(red.tests[0].error, /steps\[0\] \(http_request\)/);
    await save({ actionId: 'act_fetch', name: 'reads the rates', mock: { 'steps[0]': { status: 200, body: { rate: 2 } } }, expect: [{ path: 'vars.res.body.rate', op: 'is', value: 2 }] });
    const green = await runAll();
    assert.equal(green.tests[0].status, 'passed', JSON.stringify(green.tests[0]));
    assert.equal(executed.length, 0);
});

test('message previews use fixtures and never count as file writes or open a mailbox', async () => {
    const preview = { kind: 'file_intake', connectorId: 'inbox', threadKey: { kind: 'static', value: 'thread' },
        messageOnly: true, messageRecordId: { kind: 'static', value: 'row' }, resultVar: 'preview' };
    setActions({
        act_preview: { kind: 'sequence', steps: [preview] },
        act_read: { kind: 'sequence', steps: [{ kind: 'call_action', actionId: 'act_preview' }, { ...preview, messageOnly: false, resultVar: 'filing' }] },
    });
    await save({ actionId: 'act_preview', name: 'no fixture', expect: [{ path: 'wouldWrite.count', op: 'is', value: 0 }] });
    await save({ actionId: 'act_read', name: 'one fixture and one filing',
        mock: { 'steps[0].call.steps[0]': { message: { id: 'row', files: [] } } },
        expect: [{ path: 'wouldWrite.count', op: 'is', value: 1 }, { path: 'vars.preview.message.id', op: 'is', value: 'row' }],
    });
    const run = await runAll();
    assert.equal(run.summary.passed, 2, JSON.stringify(run.tests));
    assert.equal(executed.length, 0);
});

test('mail, record writes and automations are recorded in sent, wouldWrite and effects, never done', async () => {
    setActions({ act_close: { kind: 'sequence', steps: [
        { kind: 'send_email', to: { kind: 'static', value: 'desk@example.test' }, subject: { kind: 'static', value: 'Closed' }, body: { kind: 'static', value: 'Done' } },
        { kind: 'create_record', tableId: 'tickets', values: { status: { kind: 'static', value: 'closed' } } },
        { kind: 'run_automation', automationId: 'auto_1' },
    ] } });
    await save({
        actionId: 'act_close', name: 'closing records its effects',
        expect: [
            { path: 'sent.count', op: 'is', value: 1 },
            { path: 'sent.items[0].to', op: 'is', value: 'desk@example.test' },
            { path: 'wouldWrite.items[0].tableId', op: 'is', value: 'tickets' },
            { path: 'effects.items[0].automationId', op: 'is', value: 'auto_1' },
        ],
    });
    const run = await runAll();
    const [t] = run.tests;
    assert.equal(t.status, 'passed', JSON.stringify(t));
    assert.deepEqual(t.captured, { sent: 1, effects: 1, wouldWrite: 1 });
    assert.deepEqual(t.touch.writes, ['tickets']);
    assert.equal(t.touch.sent, 1);
    assert.equal(executed.length, 0, 'nothing was sent, written or started');
});

test('a run cut short by a limit is infra, runs once more and names the variable; never a pass', async () => {
    setActions({ act_calc: { kind: 'sequence', steps: [{ kind: 'code', source: 'return 1', resultVar: 'n' }] } });
    await save({ actionId: 'act_calc', name: 'calculates', expect: [{ path: 'ok', op: 'is', value: true }] });
    for (let i = 0; i < 10; i += 1) takeRunBudget(OWNER, Date.now(), 10);
    const run = await runAll();
    const [t] = run.tests;
    assert.equal(t.status, 'infra');
    assert.equal(t.retried, true);
    assert.match(t.error, /STUDIO_MCP_RUN_ACTION_PER_MINUTE=10/);
    assert.equal(run.verdict, 'infra');
    assert.equal(run.ok, false);
});

test('a call that leaves Bee Flow is refused and the test is error outbound_refused, even when the step swallowed it', async () => {
    setActions({ act_calc: { kind: 'sequence', steps: [{ kind: 'code', source: 'return 1', resultVar: 'n' }] } });
    executeStep = async () => {
        let answer = 'none';
        try { await fetch('http://198.51.100.7:8080/'); answer = 'reached'; } catch { answer = 'failed'; }
        return { ok: true, result: { answer } };
    };
    await save({ actionId: 'act_calc', name: 'stays inside', expect: [{ path: 'ok', op: 'is', value: true }] });
    const [t] = (await runAll()).tests;
    assert.equal(t.status, 'error');
    assert.equal(t.code, 'outbound_refused');
    assert.match(t.error, /198\.51\.100\.7/);
});

test('a step that reads a stored file from Bee Flow\'s own object store passes; it is no outbound call', async () => {
    const http = require('node:http');
    const store = http.createServer((_req, res) => { res.end('stored file'); });
    await new Promise((resolve) => store.listen(0, '127.0.0.1', () => resolve(undefined)));
    const { port } = store.address();
    const before = process.env.RUSTFS_ENDPOINT;
    process.env.RUSTFS_ENDPOINT = `http://127.0.0.1:${port}`;
    try {
        setActions({ act_calc: { kind: 'sequence', steps: [{ kind: 'code', source: 'return 1', resultVar: 'n' }] } });
        executeStep = async () => {
            const body = await new Promise((resolve, reject) => {
                http.get({ host: '127.0.0.1', port, path: '/beeflow-media/a.txt', agent: false }, (res) => {
                    let text = '';
                    res.on('data', (c) => { text += c; });
                    res.on('end', () => resolve(text));
                }).on('error', reject);
            });
            return { ok: true, result: { body } };
        };
        await save({ actionId: 'act_calc', name: 'reads a file', expect: [{ path: 'vars.n.body', op: 'is', value: 'stored file' }] });
        const [t] = (await runAll()).tests;
        assert.equal(t.status, 'passed', JSON.stringify(t));
    } finally {
        if (before === undefined) delete process.env.RUSTFS_ENDPOINT; else process.env.RUSTFS_ENDPOINT = before;
        store.closeAllConnections();
        store.close();
    }
});

test('beyond the per-call cap a test is not_run, naming the variable; filters narrow the run', async () => {
    limits = { ...limits, testsPerCall: 1 };
    await save(CUSTOMER_TEST);
    await save({ ...CUSTOMER_TEST, name: 'z second' });
    const run = await runAll();
    assert.deepEqual(run.tests.map((t) => t.status), ['passed', 'not_run']);
    assert.match(run.tests[1].error, /STUDIO_MCP_RUN_TESTS_MAX=1/);
    assert.deepEqual(run.summary, { total: 2, passed: 1, failed: 0, error: 0, infra: 0, notRun: 1 });
    // The full round (the check before publication) runs every test of the app, past the per-call count.
    const full = await runAll({ tier: 'full' });
    assert.deepEqual([full.tier, ...full.tests.map((t) => t.status)], ['full', 'passed', 'passed']);
    const only = await runAll({ names: ['z second'] });
    assert.deepEqual(only.tests.map((t) => [t.name, t.status]), [['z second', 'passed']]);
    assert.match((await runAll({ names: 'x' })).error, /list of strings/);
    assert.match((await runAll({ tier: 'slow' })).error, /tier must be one of fast/);
    const none = await runAll({ actionIds: ['act_other'] });
    assert.equal(none.tests.length, 0);
    assert.equal(none.verdict, 'not_run');
    assert.match(none.note, /No tests match/);
});

test('a rerun isolates issues, reports precisely what it covered and checks the requested version', async () => {
    const pass = await save(CUSTOMER_TEST);
    const fail = await save({ ...CUSTOMER_TEST, name: 'regression', expect: [{ path: 'vars.who', op: 'is', value: 'Other' }] });
    const { definitionVersion, releaseId } = await listTests({ appId: appRow.id }, OWNER, deps());
    assert.equal(definitionVersion, appRow.definitionVersion);
    assert.equal((await runAll({ expectVersion: definitionVersion + 1 })).code, 'release_changed');
    assert.equal((await runAll({ expectReleaseId: 'older' })).code, 'release_changed');
    assert.equal((await runAll({ only: [pass.test.id, 'removed'] })).code, 'selection_changed');
    assert.equal((await runAll({ tier: 'full', expectVersion: definitionVersion, expectReleaseId: releaseId })).verdict, 'failed');
    const retry = await runAll({ tier: 'full', status: 'issues', kind: 'action' });
    assert.deepEqual(retry.tests.map(t => t.id), [fail.test.id]);
    assert.deepEqual(retry.selection, { mode: 'filtered', total: 2, selected: 1, omitted: 1 });
    const none = await runAll({ status: 'not_run' });
    assert.equal(none.verdict, 'not_run');
    assert.equal(none.ok, false);
});

test('a selected test edited during a run cannot receive or report a stale success', async () => {
    await save(CUSTOMER_TEST);
    const d = deps();
    const racingStore = { ...store, recordTestStatuses: async (...args) => {
        await save({ ...CUSTOMER_TEST, expect: [...CUSTOMER_TEST.expect, { path: 'ok', op: 'is', value: true }] });
        return store.recordTestStatuses(...args);
    } };
    const out = await runTests({ appId: appRow.id }, OWNER, { ...d, store: () => racingStore });
    assert.equal(out.code, 'tests_changed');
    assert.equal(out.status, 409);
    assert.equal((await listTests({ appId: appRow.id }, OWNER, deps())).tests[0].status, 'not_run');
});

test('the time budget of the fast round is named by the variable actually set', async () => {
    const before = { main: process.env.STUDIO_APP_GOLIVE_FAST_BUDGET_MS, alias: process.env.STUDIO_MCP_RUN_TESTS_BUDGET_MS };
    try {
        delete process.env.STUDIO_APP_GOLIVE_FAST_BUDGET_MS;
        process.env.STUDIO_MCP_RUN_TESTS_BUDGET_MS = '1';
        let clock = 1_000;
        const d = deps();
        d.run.now = () => { clock += 5; return clock; };
        limits = { perMinute: 10, budgetMs: 60_000, maxExecuted: 500 };
        await save(CUSTOMER_TEST);
        await save({ ...CUSTOMER_TEST, name: 'z second' });
        const run = await runTests({ appId: 'app_1' }, OWNER, d);
        assert.equal(run.tests[1].status, 'not_run');
        assert.match(run.tests[1].error, /STUDIO_MCP_RUN_TESTS_BUDGET_MS=1/);
        process.env.STUDIO_APP_GOLIVE_FAST_BUDGET_MS = '2';
        const again = await runTests({ appId: 'app_1' }, OWNER, d);
        assert.match(again.tests[1].error, /STUDIO_APP_GOLIVE_FAST_BUDGET_MS=2/);
    } finally {
        for (const [k, v] of [['STUDIO_APP_GOLIVE_FAST_BUDGET_MS', before.main], ['STUDIO_MCP_RUN_TESTS_BUDGET_MS', before.alias]]) {
            if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
    }
});

test('the verdict is the worst status', () => {
    const t = (status) => ({ status });
    assert.equal(verdictOf([t('passed'), t('infra')]), 'infra');
    assert.equal(verdictOf([t('error'), t('failed')]), 'failed');
    assert.equal(verdictOf([t('not_run'), t('passed')]), 'not_run');
    assert.equal(verdictOf([]), 'passed');
});

test('a proposal shows every change before and after; only expectations that exist move; over MCP it is refused', async () => {
    await save({ ...CUSTOMER_TEST, expect: [...CUSTOMER_TEST.expect, { path: 'ok', op: 'is', value: true }] });
    const prepare = (args) => prepareProposal({ appId: 'app_1', ...args }, OWNER, deps());
    const ready = await prepare({ cause: 'the intake reads the legal name', changes: [{ test: 'customer is read', path: 'vars.who', op: 'is', value: 'ACME Ltd' }] });
    assert.equal(ready.ok, true, ready.error);
    assert.deepEqual(ready.proposal.changes.map((c) => [c.path, c.before.value, c.after.value]), [['vars.who', 'ACME', 'ACME Ltd']]);
    assert.match(ready.prompt, /^Change what 1 test\(s\) expect, because the intake reads the legal name: "customer is read" vars\.who: is "ACME" → is "ACME Ltd"\?$/);
    assert.match((await prepare({ cause: 'x', changes: [{ test: 'customer is read', path: 'vars.other', op: 'is', value: 1 }] })).error, /add one with app_upsert_test/);
    assert.match((await prepare({ cause: 'x', changes: [{ test: 'nope', path: 'vars.who', op: 'is', value: 1 }] })).error, /no test "nope"/);
    assert.match((await prepare({ cause: '', changes: [] })).error, /cause/);
    assert.match((await prepare({ cause: 'x', changes: [{ test: 'customer is read', path: 'vars.who', op: 'is', value: 'ACME' }] })).error, /already expects/);
    assert.match((await prepare({ cause: 'x', changes: [{ test: 'customer is read', path: 'vars.who', op: 'bogus', value: 1 }] })).error, /would not be valid/);
    assert.match((await proposeOverMcp()).error, /waits for a person: they confirm it in the App Studio editor/);
    assert.equal((await listTests({ appId: 'app_1' }, OWNER, deps())).tests[0].revision, 1, 'a proposal changes nothing');
});

test('a confirmed proposal is applied as the person\'s save; a test changed in between is left alone', async () => {
    await save({ ...CUSTOMER_TEST, expect: [...CUSTOMER_TEST.expect, { path: 'ok', op: 'is', value: true }] });
    const ready = await prepareProposal({ appId: 'app_1', cause: 'legal name', changes: [
        { test: 'customer is read', path: 'vars.who', op: 'is', value: 'ACME Ltd' },
        { test: 'customer is read', path: 'ok', remove: true },
    ] }, OWNER, deps());
    const out = await applyProposal('app_1', ready.proposal, OWNER, deps());
    assert.equal(out.ok, true, JSON.stringify(out));
    const detail = await readTest('app_1', (await listTests({ appId: 'app_1' }, OWNER, deps())).tests[0].id, OWNER, deps());
    assert.deepEqual(detail.test.spec.expect, [{ path: 'vars.who', op: 'is', value: 'ACME Ltd' }]);
    assert.equal(detail.test.revision, 2);
    assert.equal(audits.at(-1).entry.actor, 'person');
    const again = await applyProposal('app_1', ready.proposal, OWNER, deps());
    assert.equal(again.ok, false, 'the before no longer holds');
    assert.equal(again.skipped.length, 2);
});

test('audit rows carry counts only, never the test\'s values', async () => {
    await save(CUSTOMER_TEST);
    await runAll();
    assert.deepEqual(audits.map((a) => a.event), ['studio_app_test_saved', 'studio_app_tests_run']);
    assert.equal(JSON.stringify(audits).includes('ACME'), false);
    assert.deepEqual(audits[1].entry, { tier: 'fast', total: 1, passed: 1, failed: 0, error: 0, infra: 0, notRun: 0, free: 1 });
});

test('a fast round that no change touches says so, and does not invite new tests', () => {
    assert.match(emptyNote(0), /Write one with app_upsert_test/);
    const note = emptyNote(3);
    assert.match(note, /No test touches a change since the last publication \(3 tests exist\)/);
    assert.match(note, /tier "full"/);
    assert.doesNotMatch(note, /Write one/);
});

test('a part of a test the format does not know is refused by name, never dropped: scope, spec and expectations', async () => {
    const viaTool = await save({ ...CUSTOMER_TEST, scope: { vars: { region: 'north' }, values: 'ACME' } });
    assert.match(viaTool.error ?? '', /scope\.values is not something a run can start with/);
    assert.equal(viaTool.key, 'studio_tests.err_scope_key');
    assert.deepEqual(viaTool.values, { key: 'values', known: 'vars, form, item, params, trigger, value' });
    const { actionId: _a, name: _n, ...parts } = CUSTOMER_TEST;
    const viaPanel = await upsert({ kind: 'action', target: { actionId: 'act_intake' }, name: 'n', spec: { ...parts, expects: [] } }, OWNER, 'person');
    assert.match(viaPanel.error ?? '', /spec\.expects is not part of a test/);
    assert.equal(viaPanel.values.key, 'spec.expects');
    const viaExpect = await save({ ...CUSTOMER_TEST, expect: [{ path: 'vars.who', op: 'is', value: 'ACME', note: 'x' }] });
    assert.match(viaExpect.error ?? '', /expect\[0\]\.note is not part of a test/);
    assert.equal((await listTests({ appId: 'app_1' }, OWNER, deps())).tests.length, 0, 'nothing was stored');
    const kept = await upsert({ kind: 'action', target: { actionId: 'act_intake' }, name: 'kept', spec: { scope: { vars: { region: 'north' }, form: { file: 'a.pdf' } }, mock: parts.mock, expect: parts.expect } }, OWNER, 'person');
    assert.equal(kept.ok, true, kept.error);
    assert.deepEqual((await readTest('app_1', kept.test.id, OWNER, deps())).test.spec.scope, { vars: { region: 'north' }, form: { file: 'a.pdf' } }, 'what is saved is what was sent');
});

test('the list names each test by a key with values and offers what the simple form needs per action', async () => {
    setActions({ act_intake: { ...EXTRACT_ACTION(), name: 'Read the intake' }, act_plain: { kind: 'sequence', steps: [{ kind: 'set_variable', name: 'x', value: { kind: 'static', value: 1 } }] } });
    await save(CUSTOMER_TEST);
    const list = await listTests({ appId: 'app_1' }, OWNER, deps());
    assert.equal(list.tests[0].labelKey, 'studio_tests.label_action_named');
    assert.deepEqual(list.tests[0].labelValues, { name: 'Read the intake' });
    assert.equal(list.tests[0].coverageKey, 'studio_tests.unconfirmed');
    const intake = list.actions.find((a) => a.id === 'act_intake');
    assert.equal(intake.name, 'Read the intake');
    assert.deepEqual(intake.mockable, [{ path: 'steps[0]', kind: 'ai_extract', resultVar: 'ex' }]);
    const plain = list.actions.find((a) => a.id === 'act_plain');
    assert.equal(plain.name, null);
    assert.deepEqual(plain.stepKinds, ['set_variable']);
});

test('an action without a name is offered by what runs it: its button, or its form with the fields to fill in', async () => {
    const step = { kind: 'create_record', tableId: 'tbl_t', values: {} };
    appRow.definition = {
        screens: [
            { id: 's_board', name: 'Board', sections: [{ id: 'x1', children: [{ id: 'b1', type: 'button', props: { label: 'Quick ticket' }, onClick: 'act_quick' }] }] },
            { id: 's_new', name: 'New ticket', sections: [{ id: 'x2', children: [{
                id: 'f1', type: 'form', props: { name: 'frm_f1', submitLabel: 'Create' }, onSubmit: 'act_form',
                children: [{ id: 'i1', type: 'text_input', props: { name: 'subject', label: 'Subject' } }, { id: 'i2', type: 'select', props: { name: 'priority' } }],
            }] }] },
        ],
        actions: { act_quick: { kind: 'sequence', steps: [step] }, act_form: { kind: 'sequence', steps: [step] } },
    };
    appRow.definitionVersion += 1;
    const list = await listTests({ appId: 'app_1' }, OWNER, deps());
    const quick = list.actions.find((a) => a.id === 'act_quick');
    const form = list.actions.find((a) => a.id === 'act_form');
    assert.equal(quick.button, 'Quick ticket');
    assert.equal(quick.form, undefined);
    assert.equal(form.form, 'New ticket');
    assert.equal(form.button, undefined, 'a form is sent, its submit text is no button name');
    assert.deepEqual(form.formFields, [{ name: 'subject', label: 'Subject' }, { name: 'priority', label: 'priority' }]);
});

test('a field the test gives no value starts as its form starts it: a date of today, a fixed value; a value the test gives wins', async () => {
    const write = { kind: 'create_record', tableId: 'tbl_jobs', values: {
        date: { kind: 'formula', expr: 'form.date' }, kind: { kind: 'formula', expr: 'form.kind' }, note: { kind: 'formula', expr: 'form.note' },
    } };
    appRow.definition = {
        screens: [{ id: 's_new', name: 'New job', sections: [{ id: 'x2', children: [{
            id: 'f1', type: 'form', props: { name: 'frm_f1', submitLabel: 'Save' }, onSubmit: 'act_job',
            children: [
                { id: 'i1', type: 'input_date', props: { name: 'date', label: 'Date', defaultValue: 'today' } },
                { id: 'i2', type: 'text_input', props: { name: 'kind', label: 'Kind', defaultValue: 'repair' } },
                { id: 'i3', type: 'text_input', props: { name: 'note', label: 'Note', defaultValue: 'none' } },
            ],
        }] }] }],
        actions: { act_job: { kind: 'sequence', steps: [write] } },
    };
    appRow.definitionVersion += 1;
    const today = new Date().toISOString().slice(0, 10);
    await save({ actionId: 'act_job', name: 'saves a job', scope: { form: { note: 'given' } }, expect: [
        { path: 'wouldWrite.items[0].values.date', op: 'is', value: today },
        { path: 'wouldWrite.items[0].values.kind', op: 'is', value: 'repair' },
        { path: 'wouldWrite.items[0].values.note', op: 'is', value: 'given' },
    ] });
    const run = await runAll({ tier: 'full' });
    assert.equal(run.verdict, 'passed', JSON.stringify(run.tests[0]));
});

test('a run answers the coverage as it stands, so the Tests tab shows it at once', async () => {
    const saved = await save(CUSTOMER_TEST);
    await confirmTest('app_1', saved.test.id, 'Reads the customer from the intake file.', OWNER, deps());
    const run = await runAll({ tier: 'full' });
    assert.deepEqual(run.coverage.actions, { total: 1, covered: 1, uncovered: [] });
});

test('a test carries the value a click hands its action (a card dropped on a column), and the action reads it', async () => {
    setActions({ act_move: { kind: 'sequence', steps: [{ kind: 'set_variable', name: 'stage', value: { kind: 'formula', expr: 'value' } }] } });
    const saved = await save({ actionId: 'act_move', name: 'dropped on won', scope: { value: 'won' }, expect: [{ path: 'vars.stage', op: 'is', value: 'won' }] });
    assert.equal(saved.ok, true, saved.error);
    const run = await runAll({ tier: 'full' });
    assert.equal(run.verdict, 'passed', JSON.stringify(run.failures));
});

test('the flat shape refuses what it does not know too: a stray argument, a misspelt part, spec next to flat parts', async () => {
    const stray = await save({ ...CUSTOMER_TEST, value: 'ACME', form: { file: 'a.pdf' } });
    assert.equal(stray.key, 'studio_tests.err_unknown_key');
    assert.equal(stray.values.key, 'value');
    const misspelt = await save({ ...CUSTOMER_TEST, mocks: CUSTOMER_TEST.mock });
    assert.equal(misspelt.values?.key, 'mocks');
    const { actionId: _a, name: _n, ...parts } = CUSTOMER_TEST;
    const both = await upsert({ kind: 'action', target: { actionId: 'act_intake' }, name: 'n', spec: parts, scope: { vars: { region: 'north' } } });
    assert.equal(both.key, 'studio_tests.err_spec_and_flat');
    assert.deepEqual(both.values, { parts: 'scope' });
    assert.equal((await listTests({ appId: 'app_1' }, OWNER, deps())).tests.length, 0, 'nothing was stored');
});

test('one bounded suite of local code takes one admission, never one model charge per test', async () => {
    setActions({ act_local: { kind: 'sequence', steps: [{ kind: 'code', code: 'return {ran:true};', resultVar: 'local' }] } });
    for (let i = 0; i < 12; i++) {
        const saved = await save({ actionId: 'act_local', name: `Local calculation ${i}`, expect: [{ path: 'vars.local.ran', op: 'is', value: true }] });
        assert.ok(saved.ok, JSON.stringify(saved));
    }
    const first = await runAll({ tier: 'full' });
    assert.ok(first.ok, JSON.stringify(first.tests[0]));
    assert.equal(first.tests.length, 12);
    assert.equal(executed.length, 12);
    assert.equal(budgetCalls, 1);
    const second = await runAll({ tier: 'full' });
    assert.ok(second.ok);
    assert.equal(budgetCalls, 2, 'admission belongs only to that round');
    for (let i = 0; i < 8; i++) assert.ok(takeRunBudget(OWNER, Date.now(), 10));
    const denied = await runAll({ tier: 'full' });
    assert.equal(denied.ok, false);
    assert.equal(budgetCalls, 3, 'a refusal bars every local execution in the same round');
    assert.equal(executed.length, 24);
    assert.ok(JSON.stringify(denied).includes('local code'));
    assert.ok(!JSON.stringify(denied).includes('would call the model'));
});

test('reordering JSON object keys does not loosen an expectation, but deleting a duplicate does', () => {
    const { loosenedBy } = require('./loosening.mts');
    const before = { path: 'result', op: 'eq', value: { title: 'Desk', n: 1 } };
    const after = { ...before, value: { n: 1, title: 'Desk' } };
    const kind = { expectations: spec => spec.expect };
    const next = { expect: [after] };
    assert.equal(loosenedBy(kind, { expect: [before] }, next), null);
    assert.deepEqual(loosenedBy(kind, { expect: [before, before] }, next), ['result']);
    assert.equal(next.expect.length, 1, 'comparison keeps the candidate intact');
});

const FIXTURE_SPEC = {
    scope: { vars: { privateNote: 'synthetic scope value' } }, mock: CUSTOMER_TEST.mock, expect: CUSTOMER_TEST.expect,
    as: 'persona:reviewer', given: { tickets: [{ title: 'old synthetic value' }], 'unmapped synthetic key': [{ old: 'former row' }] },
};
const REPLACEMENT = { tickets: [{ title: 'replacement synthetic value' }] };
const fixtureTest = (options = {}) => upsert({
    actionId: CUSTOMER_TEST.actionId, name: CUSTOMER_TEST.name, spec: FIXTURE_SPEC, intent: 'Review the customer', confirm: true, ...options,
}, OWNER, 'person');

function fixtureDeps() {
    const d = deps();
    d.run.getApp = async id => id === 'app_2' ? { ...appRow, id } : (id === appRow.id ? appRow : null);
    d.run.getDataModel = async (id, owner) => {
        assert.equal(id, 'app_1');
        assert.equal(owner, OWNER);
        return { model: { tables: [{ id: 'tab_ticket', key: 'tickets', fields: [{ id: 'title_field', key: 'title', type: 'text' }, { key: 'parent', type: 'relation' }] }] } };
    };
    d.run.readData = async () => assert.fail('Repair must not read live records');
    d.twin = async () => assert.fail('Repair must not open the test twin');
    return d;
}

const fixArgs = test => ({ appId: 'app_1', testId: test.id, expectRevision: test.revision, given: REPLACEMENT });

test('repair previews, saves exactly given, prunes history and requires a fresh run and confirmation', async () => {
    const { test: saved } = await fixtureTest();
    await store.recordTestStatuses('app_1', [{ id: saved.id, status: 'passed', revision: saved.revision, release: 'original', runId: 'old-run', touch: { sent: 1 } }]);
    const before = await store.getTest('app_1', saved.id);
    assert.equal(before.confirmedBy, OWNER);
    const args = fixArgs(saved);
    const expected = { ok: true, dryRun: true, changed: true, beforeRows: 2, afterRows: 1, changedTables: ['tab_ticket'], removedUnmappedTables: 1, revision: 1 };
    const d = fixtureDeps();
    audits.length = 0;
    assert.deepEqual(await repairTestData(args, OWNER, d), expected);
    assert.deepEqual(await store.getTest('app_1', saved.id), before);
    assert.deepEqual(audits, []);

    const fixed = await repairTestData({ ...args, dryRun: false }, OWNER, d);
    assert.deepEqual(fixed, { ...expected, dryRun: false, revision: 2 });
    const after = await store.getTest('app_1', saved.id);
    assert.deepEqual(after.spec, { ...before.spec, given: REPLACEMENT });
    assert.deepEqual(
        { name: after.name, target: after.target, intent: after.intent, origin: after.origin },
        { name: before.name, target: before.target, intent: before.intent, origin: before.origin },
    );
    for (const key of ['confirmedBy', 'confirmedAt', 'lastStatus', 'lastRunAt', 'lastRunId', 'lastRelease', 'touch']) assert.equal(after[key], null, key);
    assert.equal(await store.recordTestStatuses('app_1', [{ id: saved.id, status: 'passed', revision: 1 }]), 0);
    assert.equal(await store.confirmTest('app_1', saved.id, OWNER, before.intent, 1), null);
    const revisions = await store.listRevisions('app_1', saved.id);
    assert.deepEqual(revisions.map(r => [r.revision, r.spec]), [[2, after.spec], [1, before.spec]]);
    assert.deepEqual(audits, [{ event: 'studio_app_test_data_repaired', entry: { revision: 2, beforeRows: 2, afterRows: 1, changedTableCount: 2 } }]);
    assert.match((await repairTestData({ ...args, dryRun: false }, OWNER, d)).error, /changed/);

    await store.confirmTest('app_1', saved.id, OWNER, before.intent);
    const confirmed = await store.getTest('app_1', saved.id);
    const noOp = await repairTestData({ ...args, expectRevision: 2, dryRun: false }, OWNER, d);
    assert.deepEqual(noOp, { ok: true, dryRun: false, changed: false, beforeRows: 1, afterRows: 1, changedTables: [], removedUnmappedTables: 0, revision: 2 });
    assert.deepEqual(await store.getTest('app_1', saved.id), confirmed);
    assert.equal(audits.length, 1);

    maxRevisions = 1;
    const cleared = await repairTestData({ ...args, expectRevision: 2, given: {}, dryRun: false }, OWNER, d);
    assert.equal(cleared.revision, 3);
    assert.equal(cleared.afterRows, 0);
    const [only] = await store.listRevisions('app_1', saved.id);
    assert.equal(only.revision, 3);
    assert.ok(!Object.hasOwn(only.spec, 'given'));
    assert.equal((await store.listRevisions('app_1', saved.id)).length, 1);
    assert.equal(executed.length, 0);
    assert.equal(budgetCalls, 0);
});

test('repair rejects an editor, inaccessible app, wrong app, malformed payload and stale revision', async () => {
    const { test: saved } = await fixtureTest();
    const args = { ...fixArgs(saved), dryRun: false };
    const d = fixtureDeps();
    const denied = { ...d, store: () => assert.fail('Authorization must precede saved test access') };
    assert.equal((await repairTestData(args, EDITOR, denied)).status, 403);
    assert.equal((await repairTestData(args, 'another_user', denied)).status, 404);
    assert.equal((await repairTestData(args, OWNER, { ...denied, run: { ...d.run, canWrite: () => false } })).status, 404);
    assert.equal((await repairTestData({ ...args, appId: 'app_2' }, OWNER, d)).status, 404);
    assert.equal((await repairTestData({ ...args, testId: saved.name }, OWNER, d)).status, 404);
    assert.equal((await repairTestData({ ...args, expectRevision: 2 }, OWNER, d)).status, 409);
    const cases = [
        { dryRun: 'false' }, { expectRevision: '1' }, { given: null }, { given: [] },
        { given: { tickets: {} } }, { given: { tickets: Array(201).fill({}) } }, { given: { tickets: [{ privateField: 'synthetic marker' }] } },
        { given: { synthetic_marker: [] } }, { given: { tickets: [], tab_ticket: [] } },
        { given: { tickets: [{ title: 'x'.repeat(65_537) }] } },
        { given: { tickets: [{ title: 'ሀ'.repeat(150_000) }] } },
        { given: { tickets: [{ parent: 'plain record id' }] } },
        { given: { tickets: [{ parent: { $ref: 'missing.example' } }] } },
        { given: { tickets: [{ title: 'first', title_field: 'second' }] } },
        { spec: { expect: [] } }, { as: 'persona:other' }, { mock: {} },
    ];
    for (const input of cases) {
        const refused = await repairTestData({ ...args, ...input }, OWNER, d);
        assert.equal(typeof refused.error, 'string', JSON.stringify(Object.keys(input)));
        assert.doesNotMatch(JSON.stringify(refused), /synthetic marker|synthetic_marker|privateField|plain record id/);
    }
    const nonAction = await store.upsertTest('app_1', { kind: 'component', target: {}, targetKey: 'component', name: 'other', spec: {}, origin: 'person', userId: OWNER });
    assert.equal((await repairTestData({ ...args, testId: nonAction.test.id }, OWNER, d)).status, 404);
    assert.equal((await store.getTest('app_1', saved.id)).revision, 1);
    assert.ok(!audits.some(a => a.event === 'studio_app_test_data_repaired'));
});

test('two repairs cannot both save, and a deletion before the CAS cannot recreate the test', async () => {
    const { test: saved } = await fixtureTest();
    const args = { ...fixArgs(saved), dryRun: false };
    const d = fixtureDeps();
    const [a, b] = await Promise.all([
        repairTestData(args, OWNER, d),
        repairTestData({ ...args, given: { tickets: [{ title: 'competing synthetic value' }] } }, OWNER, d),
    ]);
    assert.deepEqual([a.revision, b.revision].filter(Boolean), [2]);
    assert.deepEqual([a.status, b.status].filter(Boolean), [409]);
    assert.equal((await store.listRevisions('app_1', saved.id)).length, 2);

    d.store = () => ({
        ...store,
        repairTestData: async (...params) => {
            await store.deleteTest('app_1', saved.id);
            return store.repairTestData(...params);
        },
    });
    const gone = await repairTestData({ ...args, given: {}, expectRevision: 2 }, OWNER, d);
    assert.equal(gone.status, 409);
    assert.equal(await store.getTest('app_1', saved.id), null);
    assert.equal(await store.countTests('app_1'), 0);
});

test('a concurrent human confirmation prevents overwriting the same test revision', async () => {
    const { test: saved } = await fixtureTest({ confirm: false });
    const d = fixtureDeps();
    d.store = () => ({
        ...store,
        repairTestData: async (...params) => {
            const confirmed = await store.confirmTest('app_1', saved.id, OWNER, saved.intent, saved.revision);
            assert.equal(confirmed.revision, saved.revision);
            return store.repairTestData(...params);
        },
    });
    const repaired = await repairTestData({ ...fixArgs(saved), dryRun: false }, OWNER, d);
    assert.equal(repaired.status, 409);
    const current = await store.getTest('app_1', saved.id);
    assert.equal(current.confirmedBy, OWNER);
    assert.deepEqual(current.spec.given, FIXTURE_SPEC.given);
});

test('ordinary AI saves cannot change, omit or concurrently overwrite saved given rows or persona', async () => {
    const { test: saved } = await fixtureTest();
    const { given, as, ...base } = FIXTURE_SPEC;
    assert.match((await save({ ...CUSTOMER_TEST, scope: base.scope })).error, /given/);
    const write = spec => ({ appId: 'app_1', actionId: CUSTOMER_TEST.actionId, name: CUSTOMER_TEST.name, spec });
    for (const [spec, reason] of [[{ ...base, as }, /given/], [{ ...base, given }, /\(as\)/], [{ ...FIXTURE_SPEC, as: 'persona:other' }, /\(as\)/]]) {
        assert.match((await upsertTest(write(spec), OWNER, deps())).error, reason);
    }
    const extended = { ...FIXTURE_SPEC, expect: [...FIXTURE_SPEC.expect, { path: 'vars.who', op: 'isNotEmpty' }] };
    assert.equal((await upsertTest(write(extended), OWNER, deps())).saved, 'updated');
    const before = await store.getTest('app_1', saved.id);
    assert.equal(before.confirmedBy, OWNER);
    const d = fixtureDeps();
    d.store = () => ({
        ...store,
        upsertTest: async (...params) => {
            assert.equal((await repairTestData({ ...fixArgs(before), dryRun: false }, OWNER, fixtureDeps())).ok, true);
            return store.upsertTest(...params);
        },
    });
    assert.equal((await upsertTest(write(extended), OWNER, d)).status, 409);
    assert.deepEqual((await store.getTest('app_1', saved.id)).spec.given, REPLACEMENT);
});

test('the MCP action test schema exposes the fixture and persona fields for creation and preservation', () => {
    const upsertTool = STUDIO_TOOLS.find(tool => tool.name === 'app_upsert_test');
    const repairTool = STUDIO_TOOLS.find(tool => tool.name === 'app_repair_test_data');
    const spec = upsertTool.parameters.properties.spec.properties;
    assert.equal(spec.as.type, 'string');
    assert.equal(spec.given.type, 'object');
    assert.equal(repairTool.parameters.properties.given.additionalProperties.items.type, 'object');
});
