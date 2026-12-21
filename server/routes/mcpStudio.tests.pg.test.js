'use strict';

/** Exercise the Studio route over HTTP with the MCP SDK, scoped tokens and a private Postgres database.
 * Only account membership and the licence are supplied by the test. No external service or real user data. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { AjvJsonSchemaValidator } = require('@modelcontextprotocol/sdk/validation/ajv');
const { owner, connect, start } = require('../testUtils/studioMcpClients').studioMcpClients();
const { TEST_KINDS, TEST_KIND_NAMES } = require('../appStudio/appTests/kinds.mts');
let appId, reader, writer;

const definition = value => ({
    schemaVersion: 3, meta: { name: 'Orders' }, theme: {}, homeScreenId: 's_home',
    screens: [{ id: 's_home', name: 'Home', sections: [{ id: 'sec1', children: [] }] }],
    actions: { act_save: { kind: 'sequence', name: 'Save', steps: [{ kind: 'set_variable', name: 'saved', value: { kind: 'static', value } }] } },
});
const saveDraft = async value => assert.ok((await require('../stores/studioAppStore').saveDefinition(appId, owner, definition(value)))?.ok);

before(async () => {
    await start();
    const apps = require('../stores/studioAppStore');
    appId = (await apps.createStudioApp({ userId: owner, name: 'Orders' })).id;
    await saveDraft(true);
    reader = await connect('read');
    writer = await connect('write');
}, { timeout: 120_000 });

async function call(client, name, args = {}, isError = false) {
    const response = await client.callTool({ name, arguments: { appId, ...args } });
    assert.equal(response.isError, isError, JSON.stringify(response.content).slice(0, 500));
    assert.deepEqual(response.structuredContent, JSON.parse(response.content[0].text));
    return response.structuredContent;
}

const saves = (name, value) => ({
    name, kind: 'action', target: { actionId: 'act_save' },
    spec: { expect: [{ path: 'vars.saved', op: 'eq', value }] }, intent: 'Saving records the chosen state.',
});

test('read tokens see the current spec but cannot run, write, confirm or replace test inputs', async () => {
    const names = new Set((await reader.listTools()).tools.map(t => t.name));
    for (const name of ['app_get_test', 'app_list_tests', 'app_list_test_runs', 'app_get_test_run', 'app_propose_test_data']) assert.ok(names.has(name), name);
    for (const name of ['app_save_test', 'app_upsert_test', 'app_delete_test', 'app_run_tests', 'app_upsert_test_data', 'app_propose_baseline', 'app_propose_expectation']) {
        assert.ok(!names.has(name), name);
        const denied = await reader.callTool({ name, arguments: { appId, ...saves('Denied', true), verify: true } });
        assert.equal(denied.isError, true);
        assert.match(denied.content[0].text, /not available to this token/);
    }
    assert.equal((await call(reader, 'app_list_tests', { compact: true })).total, 0);
});

test('SDK discovery describes all registered kinds, their spec fields and row expectations', async () => {
    const tools = new Map((await writer.listTools()).tools.map(t => [t.name, t]));
    const schema = tools.get('app_upsert_test').inputSchema;
    for (const tool of ['app_list_tests', 'app_upsert_test', 'app_run_tests']) {
        assert.deepEqual(tools.get(tool).inputSchema.properties.kind.enum, TEST_KIND_NAMES);
    }
    const validate = new AjvJsonSchemaValidator().getValidator(schema);
    const eq = path => [{ path, op: 'eq', value: true }];
    const samples = {
        action: [{ actionId: 'save' }, { expect: eq('ok') }],
        trigger: [{ triggerId: 'after' }, { write: { table: 'orders', event: 'create' }, expect: [{ path: 'fired', op: 'eq', value: 1 }] }],
        screen: [{ screenId: 'home' }, { as: 'persona:user', journey: [{ fill: 'title', value: 'Tea' }], expect: eq('screen.shown') }],
        public: [{ screenId: 'public' }, { viewport: 'mobile', journey: [{ click: 'order' }], expect: eq('screen.shown') }],
        access: [{}, { probes: [{ as: 'persona:user', table: 'orders', read: { count: 1 } }] }],
        component: [{ component: 'Card' }, { values: {}, journey: [{ click: 'Save' }], expect: [{ path: 'layout', op: 'fits' }] }],
        measure: [{ measure: 'sales' }, { expect: { rows: { rows: [{ sales: 3 }] } } }],
        recipe: [{ table: 'sales' }, { given: { orders: [{ price: 3 }] }, expect: { count: 1 } }],
        load: [{ source: 'orders' }, { input: [{ price: 3 }], expect: { inserted: 1, rejected: 0 } }],
    };
    for (const kind of TEST_KIND_NAMES) {
        const [target, spec] = samples[kind];
        const checked = validate({ appId, kind, name: 'SDK sample', target, spec, verify: true });
        assert.equal(checked.valid, true, kind + ' ' + checked.errorMessage);
        for (const key of TEST_KINDS[kind].specKeys) assert.ok(Object.hasOwn(schema.properties.spec.properties, key), kind + '.' + key);
    }
    assert.equal(validate({ appId, ...saves('x', true), verify: 'false' }).valid, false);
});

test('an MCP client can save, verify, inspect, diagnose, repair the draft and retry only failures', async () => {
    const green = saves('It saves', true);
    const red = saves('It stays pending', false);
    await call(writer, 'app_upsert_test', { ...green, verify: 'false' }, true);
    await call(writer, 'app_upsert_test', { ...green, confirm: true }, true);
    assert.equal((await call(reader, 'app_list_tests', { compact: true })).total, 0);
    const a = await call(writer, 'app_upsert_test', { ...green, verify: true });
    assert.equal(a.verification.status, 'passed', JSON.stringify(a));
    assert.equal(a.test.confirmed, false);
    const b = await call(writer, 'app_upsert_test', { ...red, verify: true });
    assert.equal(b.ok, true);
    assert.equal(b.verification.status, 'failed');
    assert.equal(b.verification.failures[0].actual, true);
    const read = await call(reader, 'app_get_test', { testId: b.test.id });
    assert.deepEqual(read.test.spec.expect, red.spec.expect);
    assert.equal(read.revisions, undefined);
    assert.deepEqual(read.test.lastResult.paths, ['vars.saved']);
    assert.equal(read.test.lastResult.roundId, b.verification.roundId);
    assert.deepEqual(Object.keys(read.test.lastResult).sort(), ['ms', 'paths', 'roundId']);
    const refused = await call(writer, 'app_upsert_test', { ...red, spec: green.spec, verify: true }, true);
    assert.match(refused._fixHint, /app_get_test/);
    const initial = await call(reader, 'app_list_tests', { compact: true, status: 'issues' });
    assert.deepEqual(initial.tests.map(t => t.id), [b.test.id]);
    assert.equal(initial.screens, undefined);
    const run = await call(writer, 'app_run_tests', { tier: 'full', compact: true, expectReleaseId: initial.releaseId });
    assert.equal(run.verdict, 'failed');
    assert.equal(run.summary.passed, 1);
    assert.equal(run.tests, undefined);
    assert.deepEqual(run.retry.only, [b.test.id]);
    await saveDraft(false);
    const stale = await call(writer, 'app_run_tests', { ...run.retry, expectReleaseId: initial.releaseId }, true);
    assert.equal(stale.code, 'release_changed');
    const changed = await call(reader, 'app_list_tests', { status: 'issues' });
    assert.equal(changed.tests[0].lastResult, undefined);
    assert.equal(changed.tests[0].previousStatus, 'failed');
    assert.equal(changed.tests[0].status, 'not_run');
    const fixed = await call(writer, 'app_run_tests', { status: 'issues', expectVersion: changed.definitionVersion });
    assert.equal(fixed.verdict, 'passed');
    assert.deepEqual(fixed.tests.map(t => t.id), [b.test.id]);
    assert.deepEqual(fixed.selection, { mode: 'filtered', total: 2, selected: 1, omitted: 1 });
    const empty = await call(writer, 'app_run_tests', { status: 'issues' });
    assert.equal(empty.verdict, 'not_run');
    assert.equal(empty.ok, false);
    await call(writer, 'app_run_tests', { only: [] }, true);
    await call(writer, 'app_run_tests', { testIds: [b.test.id] }, true);
});

test('deletion is scoped, revision guarded, advertised as destructive and restricted to a write token', async () => {
    const deletion = (await writer.listTools()).tools.find(t => t.name === 'app_delete_test');
    assert.equal(deletion.annotations.readOnlyHint, false);
    assert.equal(deletion.annotations.destructiveHint, true);
    assert.deepEqual(deletion.inputSchema.required, ['appId', 'testId']);
    const sample = saves('Remove this one', false);
    const saved = await call(writer, 'app_upsert_test', { ...sample, expectRevision: 0 });
    const testId = saved.test.id;
    const before = { testId, expectRevision: saved.test.revision };
    assert.equal((await call(writer, 'app_upsert_test', { ...sample, expectRevision: 0 }, true)).code, 'test_changed');
    for (const bad of [{ name: sample.name }, { testId: sample.name }, { testId: [testId] }, { testId, all: true }, { testId, expectRevision: 0 }]) {
        await call(writer, 'app_delete_test', bad, true);
    }
    const other = await require('../stores/studioAppStore').createStudioApp({ userId: owner, name: 'Another' });
    assert.equal((await call(writer, 'app_delete_test', { ...before, appId: other.id }, true)).status, 404);
    const blocked = await reader.callTool({ name: 'app_delete_test', arguments: { appId, ...before } });
    assert.equal(blocked.isError, true);
    const spec = { expect: [...sample.spec.expect, { path: 'ok', op: 'eq', value: true }] };
    const update = await call(writer, 'app_upsert_test', { ...sample, spec, expectRevision: 1 });
    assert.equal(update.test.revision, 2);
    assert.equal((await call(writer, 'app_delete_test', before, true)).code, 'test_changed');
    assert.equal((await call(reader, 'app_get_test', { testId })).test.revision, 2);
    const removed = await call(writer, 'app_delete_test', { testId, expectRevision: 2 });
    assert.equal(removed.removed, true);
    assert.equal(removed.test.id, testId);
    assert.equal(removed.total, saved.total - 1);
    assert.equal((await call(reader, 'app_get_test', { testId }, true)).status, 404);
    assert.equal((await call(writer, 'app_delete_test', { testId }, true)).code, 'test_not_found');
});

async function sharedEditor(t) {
    const h = require('../testUtils/routeHarness');
    const pass = (_req, _res, next) => next();
    const api = h.serve('/api/studio-apps', require('./studioApps/tests.mts').makeTestsRouter({
        requireAuth: pass, requireManageApps: pass, gateOwnedApp: pass, userOf: () => owner,
    }), { user: { ...h.USER, id: owner } });
    t.after(api.close);
    const apps = require('../stores/studioAppStore');
    const app = await apps.createStudioApp({ userId: owner, name: 'Shared tests' });
    assert.ok((await apps.saveDefinition(app.id, owner, definition(true))).ok);
    const base = `/api/studio-apps/${app.id}/tests`;
    async function editor(method, path, body, expected = 200) {
        const res = await api.call(method, base + path, { body });
        assert.equal(res.status, expected, res.text);
        return res.body;
    }
    return { app, editor };
}

test('a person can restore a version with no intent, while omissions and MCP saves preserve a confirmed intent', async t => {
    const { app, editor } = await sharedEditor(t);
    const { target, spec, kind, name } = saves('Restore original', true);
    const sample = { appId: app.id, target, spec, kind, name };
    const first = await call(writer, 'app_upsert_test', sample);
    const single = '/' + first.test.id;
    const purpose = 'Only completed orders can be saved.';
    const confirmed = await editor('POST', single + '/confirm', { intent: purpose, expectRevision: 1 });
    assert.equal(confirmed.test.revision, 2);
    assert.equal(confirmed.test.confirmed, true);
    const same = await call(writer, 'app_upsert_test', { ...sample, expectRevision: 2 });
    assert.equal(same.test.intent, purpose);
    assert.equal(same.test.confirmed, true);
    const omitted = await editor('PUT', single, { spec, expectRevision: 2 });
    assert.equal(omitted.test.intent, purpose);
    const previous = (await editor('GET', single)).revisions.find(r => r.revision === 1);
    assert.equal(previous.intent, null);
    const restored = await editor('PUT', single, { spec: previous.spec, intent: previous.intent, expectRevision: 2 });
    assert.equal(restored.test.intent, null);
    assert.equal(restored.test.confirmed, false);
    assert.equal(restored.test.revision, 3);
    const latest = (await editor('GET', single)).revisions;
    assert.deepEqual(latest.map(r => [r.revision, r.intent]), [[3, null], [2, purpose], [1, null]]);
});

test('the editor and MCP share one history and protect each other’s edits during deletion', async t => {
    const { app, editor } = await sharedEditor(t);
    const first = await call(writer, 'app_upsert_test', { appId: app.id, ...saves('Save', false), verify: true });
    const ids = { appId: app.id, testId: first.test.id };
    const single = `/${ids.testId}`;

    const failed = await editor('GET', '?status=issues');
    assert.deepEqual(failed.tests.map(row => row.id), [ids.testId]);
    const { roundId } = first.verification;
    const details = await editor('GET', single + '/runs?roundId=' + roundId);
    assert.deepEqual(details.tests, (await call(reader, 'app_get_test_run', { ...ids, roundId })).tests);
    const revised = await editor('PUT', single, { spec: saves('Save', true).spec, expectRevision: 1 });
    assert.equal(revised.test.revision, 2);
    const conflict = await call(writer, 'app_delete_test', { ...ids, expectRevision: 1 }, true);
    assert.equal(conflict.code, 'test_changed');
    const retry = await editor('POST', '/run', { only: [ids.testId] });
    assert.equal(retry.verdict, 'passed');
    const history = await call(reader, 'app_list_test_runs', ids);
    assert.deepEqual(history.runs.map(r => [r.roundId, r.status]), [[retry.roundId, 'passed'], [roundId, 'failed']]);
    assert.deepEqual((await editor('GET', single + '/runs')).runs, history.runs);
    await editor('DELETE', single + '?expectRevision=1', undefined, 409);
    const removed = await call(writer, 'app_delete_test', { ...ids, expectRevision: 2 });
    assert.equal(removed.removed, true);
    assert.deepEqual((await editor('GET', '')).tests, []);
    await editor('GET', single + '/runs?roundId=' + roundId, undefined, 404);
});

test('round details survive reconnects and reruns, are paged by test, and disappear with each deleted test', async () => {
    const apps = require('../stores/studioAppStore');
    const app = await apps.createStudioApp({ userId: owner, name: 'History' });
    const inApp = (client, name, args = {}, failed = false) => call(client, name, { appId: app.id, ...args }, failed);
    assert.ok((await apps.saveDefinition(app.id, owner, definition(true))).ok);
    const first = await inApp(writer, 'app_upsert_test', { ...saves('A', false), verify: true });
    const testId = first.test.id;
    assert.equal(first.verification.historyAvailable, true);
    const second = await inApp(writer, 'app_upsert_test', saves('B', true));
    const { roundId, historyAvailable, verdict } = await inApp(writer, 'app_run_tests', { tier: 'full', compact: true });
    assert.equal(historyAvailable, true);
    assert.equal(verdict, 'failed');
    assert.ok((await apps.saveDefinition(app.id, owner, definition(false))).ok);
    const rerun = await inApp(writer, 'app_run_tests', { only: [testId] });
    assert.equal(rerun.verdict, 'passed');

    const fresh = await connect('read');
    try {
        const get = (args, failed = false) => inApp(fresh, 'app_get_test_run', args, failed);
        const history = await inApp(fresh, 'app_list_test_runs', { testId, limit: 2 });
        assert.equal(history.total, 3);
        assert.equal(history.nextOffset, 2);
        const beyond = await inApp(fresh, 'app_list_test_runs', { testId, offset: 3 });
        assert.deepEqual([beyond.runs, beyond.total, beyond.nextOffset], [[], 3, null]);
        assert.deepEqual(history.runs.map(r => [r.roundId, r.status]), [[rerun.roundId, 'passed'], [roundId, 'failed']]);
        assert.equal((await inApp(fresh, 'app_list_test_runs', { offset: history.nextOffset })).runs[0].roundId, first.verification.roundId);
        assert.equal((await get({ testId })).roundId, rerun.roundId);
        const page = await get({ roundId, limit: 1 });
        assert.equal(page.verdict, 'failed');
        assert.equal(page.summary.passed, 1);
        assert.ok(page.ms >= 0);
        assert.ok(Date.parse(page.startedAt) <= Date.parse(page.finishedAt));
        assert.equal(page.nextOffset, 1);
        const rest = await get({ roundId, offset: page.nextOffset, limit: 1 });
        assert.equal(rest.nextOffset, null);
        assert.notEqual(page.tests[0].id, rest.tests[0].id);
        const previous = await get({ roundId, testId });
        const outcome = previous.tests[0];
        assert.equal(outcome.status, 'failed');
        assert.equal(outcome.revision, 1);
        assert.equal(outcome.wasStatus, 'failed');
        assert.deepEqual(outcome.failures, [{ path: 'vars.saved', op: 'eq', expected: false, actual: true }]);
        assert.equal(outcome.steps[0].kind, 'set_variable');
        assert.equal(outcome.steps[0].result, undefined);
        assert.equal(outcome.steps[0].status, 'ok');
        assert.equal(outcome.steps[0].error, undefined);
        assert.ok(outcome.runId);
        assert.equal((await get({ runId: outcome.runId })).roundId, roundId);
        assert.equal((await call(fresh, 'app_get_test_run', { roundId }, true)).status, 404);
        for (const bad of [{}, { roundId, limit: 100 }, { testId, offset: 1 }, { roundId, testIds: [] }]) {
            assert.ok((await get(bad, true)).error);
        }
        await inApp(writer, 'app_delete_test', { testId, expectRevision: 1 });
        assert.equal((await get({ roundId, testId }, true)).status, 404);
        assert.equal((await get({ roundId })).tests[0].id, second.test.id);
        const afterDelete = await get({ roundId, offset: page.nextOffset, limit: 1 });
        assert.deepEqual([afterDelete.roundId, afterDelete.tests, afterDelete.total, afterDelete.nextOffset], [roundId, [], 1, null]);
        assert.equal(afterDelete.summary.total, 2, 'the original round counts and the available details are separate');
        assert.equal((await inApp(fresh, 'app_list_test_runs', { testId })).total, 0);
        await inApp(writer, 'app_delete_test', { testId: second.test.id });
        assert.equal((await get({ roundId }, true)).status, 404);
    } finally { await fresh.close(); }
});

test('saved history never carries live text, even when a check directly compares the text', async () => {
    const sensitive = 'fictional.private.value@example.test';
    const sample = saves('A string check for ' + sensitive, sensitive);
    const saved = await call(writer, 'app_upsert_test', { ...sample, verify: true });
    assert.equal(saved.verification.status, 'failed');
    const testId = saved.test.id;
    const history = await call(reader, 'app_get_test_run', { testId });
    assert.equal(JSON.stringify(history).includes(sensitive), false);
    assert.equal(history.tests[0].name, undefined);
    assert.equal(history.tests[0].target, undefined);
    assert.deepEqual(history.tests[0].failures[0].expected, { redacted: true, type: 'string' });
    await call(writer, 'app_delete_test', { testId });
});

test('history never carries business numbers supplied by a test', async () => {
    const identifier = 1070358214;
    const result = await call(writer, 'app_upsert_test', { ...saves('A numeric identifier', identifier), verify: true });
    const testId = result.test.id;
    const history = await call(reader, 'app_get_test_run', { testId });
    assert.equal(JSON.stringify(history).includes(String(identifier)), false);
    assert.deepEqual(history.tests[0].failures[0].expected, { redacted: true, type: 'number' });
    await call(writer, 'app_delete_test', { testId });
});
