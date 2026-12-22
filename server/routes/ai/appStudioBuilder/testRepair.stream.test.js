'use strict';

// Real test runner, tool gates, saved app and chat. Only the model is scripted.
delete process.env.REDIS_URL;
process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { scriptBuilderModel, eventsOf } = require('../../../testUtils/builderStreamModel');
const { script, seen, call, say } = scriptBuilderModel();
const { useBuilderOrg, OWNER } = require('../../../testUtils/studioAppBuilders');
const { emptyDefinition } = require('../../../appStudio/componentSpecs');
const { upsertTest, runTests, defaultStore } = require('../../../appStudio/appTests/runTests.mts');
const org = useBuilderOrg();
let api, appId;
const actionId = 'act_customer';
const value = n => ({ kind: 'static', value: n });
const ids = [];
const expectations = [];

before(async () => {
    const def = emptyDefinition('CRM');
    def.actions = { [actionId]: { kind: 'sequence',
        steps: [{ kind: 'set_variable', name: 'score', value: value(0) }] } };
    appId = await org.setup({ definition: def });
    const mount = require('express').Router();
    mount.use('/builder', require('../appStudioBuilder'));
    api = org.serve(mount);
    for (const [op, expected] of [['is', 8], ['gt', 7], ['gte', 8]]) {
        const expect = [{ path: 'vars.score', op, value: expected }];
        const saved = await upsertTest({ appId, kind: 'action', target: { actionId }, name: 'Score ' + op, spec: { expect } }, OWNER.id);
        assert.ok(saved.ok, saved.error);
        ids.push(saved.test.id);
        expectations.push(expect);
    }
    const result = await runTests({ appId, only: ids }, OWNER.id);
    assert.equal(result.summary?.failed, 3, JSON.stringify(result.failures));
}, { timeout: 90000 });
after(() => org.close());

async function request(message, ...steps) {
    seen.length = 0;
    script.push(...steps);
    const res = await api.call('POST', '/api/studio-apps/builder/stream', {
        user: OWNER, body: { appId, message, workMode: 'build' },
    });
    assert.equal(res.status, 200);
    const events = eventsOf(res.text);
    const byName = name => events.filter(e => e.event === name).map(e => e.data);
    return byName;
}

async function repair(...steps) {
    const events = await request('kan je de testen fixen die op error staan', ...steps);
    assert.deepEqual(events('error'), []);
    return events;
}

const failed = () => call('failures', 'app_run_tests', { status: 'issues', compact: true });
const change = n => call('repair', 'app_update_step', { actionId, path: 'steps[0]', patch: { value: value(n) } });

test('a repair without a test run cannot claim success', async () => {
    const events = await repair(say('All fixed.'));
    assert.equal(events('done').at(-1).finalized, false);
    assert.doesNotMatch(JSON.stringify(events('message')), /All fixed/);
    assert.match(JSON.stringify(events('message')), /No tests ran/);
});

test('listing issues alone verifies exactly that selection once before answering', async () => {
    const events = await repair(call('list', 'app_list_tests', { status: 'issues', compact: true }), say('All fixed.'));
    assert.equal(events('tool_call').filter(e => e.name === 'app_run_tests').length, 1);
    assert.equal(events('test_report').at(-1)?.summary.failed, 3);
    assert.match(JSON.stringify(events('message')), /0 of 3 tests passed/);
});

test('a read-only loop ends with the real failure count and never reports a successful repair', async () => {
    const events = await repair(failed(), say('Everything is fixed.'));
    assert.equal(events('test_report').at(-1)?.summary.failed, 3);
    assert.equal(events('done').at(-1).finalized, false);
    const reply = JSON.stringify(events('message'));
    assert.doesNotMatch(reply, /Everything is fixed|checked your draft/);
    assert.match(reply, /0 of 3 tests passed/);
    assert.equal(events('tool_call').filter(e => e.name === 'app_run_tests').length, 1);
});

test('a failed explicit recheck is not run twice and overrides a false success message', async () => {
    const events = await repair(failed(), change(1), call('verify', 'app_run_tests', { only: ids, compact: true }), say('All fixed.'));
    assert.equal(events('tool_call').filter(e => e.name === 'app_run_tests').length, 2);
    assert.equal(events('test_report').at(-1)?.summary.failed, 3);
    assert.doesNotMatch(JSON.stringify(events('message')), /All fixed/);
    assert.match(JSON.stringify(events('message')), /0 of 3 tests passed/);
});

test('a repair reruns the same three tests when the model forgets, without changing their expectations', async () => {
    const events = await repair(failed(), call('read', 'app_get_action', { actionId }), change(8), say('Adjusted the score.'));
    const report = events('test_report').at(-1);
    assert.ok(seen[0].tools.includes('app_update_step'));
    assert.equal(report?.verdict, 'passed', JSON.stringify(report));
    assert.equal(report.summary.passed, 3);
    assert.equal(report.changed, false);
    const tests = await defaultStore().listTests(appId);
    assert.equal(tests.length, 3);
    assert.deepEqual(ids.map(id => tests.find(t => t.id === id).spec.expect), expectations);
    assert.ok(tests.every(t => t.lastStatus === 'passed'));
});

test('a passing subset cannot hide an unresolved failure from the same revision', async () => {
    const events = await repair(change(9), call('all', 'app_run_tests', { only: ids, compact: true }),
        call('subset', 'app_run_tests', { only: [ids[1]], compact: true }), say('All fixed.'));
    const report = events('test_report').at(-1);
    assert.equal(report.verdict, 'failed');
    assert.equal(report.summary.passed, 2);
    assert.equal(report.summary.failed, 1);
    assert.doesNotMatch(JSON.stringify(events('message')), /All fixed/);
    assert.equal(events('tool_call').filter(e => e.name === 'app_run_tests').length, 2);
});

test('a React proposal must verify the failing action from before staging, even with no manual rerun', async t => {
    const { _setRenderer } = require('../../../appStudio/code/codeRender.mts');
    const { _setComponentRenderer } = require('../../../appStudio/appTests/kinds/component.mts');
    const { getStudioApp } = require('../../../stores/studioAppStore');
    _setRenderer(async () => ({ ok: false, code: 'no_renderer' }));
    t.after(() => _setRenderer());
    const screenId = (await getStudioApp(appId)).definition.homeScreenId;
    const setup = await request('Add a React customer panel.',
        change(0),
        call('create', 'app_code_component', { name: 'CustomerPanel', source: 'export default function CustomerPanel(){return <h1>Customers</h1>}' }),
        call('place', 'app_code_screen', { name: 'Customers', component: 'CustomerPanel', screenId }),
        say('Added the panel.'));
    assert.deepEqual(setup('error'), []);
    const before = await getStudioApp(appId);
    assert.ok(before.definition.codeComponents.CustomerPanel);
    _setComponentRenderer(async () => ({ ok: true, text: 'Customers', calls: [], errors: [] }));
    t.after(() => _setComponentRenderer());
    await defaultStore().upsertTest(appId, {
        kind: 'component', target: { component: 'CustomerPanel' }, targetKey: 'CustomerPanel', name: 'Has title',
        userId: OWNER.id, origin: 'ai', spec: { values: {}, expect: [{ path: 'text', op: 'contains', value: 'Customers' }] },
    });
    assert.equal((await runTests({ appId, only: ids }, OWNER.id)).summary.failed, 3);
    const rejected = await request('Fix the failing tests.', failed(), change(1), say('All fixed.'));
    assert.equal(rejected('error').at(-1)?.code, 'validation_failed');
    assert.equal(rejected('test_report').at(-1)?.proposal, 'discarded');
    assert.equal(rejected('test_report').at(-1)?.summary.failed, 3);
    assert.equal((await getStudioApp(appId)).definitionVersion, before.definitionVersion);
    assert.doesNotMatch(JSON.stringify(rejected('message')), /All fixed/);
    const corrected = await repair(failed(), change(8), say('Corrected the action.'));
    const report = corrected('test_report').at(-1);
    assert.equal(report.verdict, 'passed');
    assert.equal(report.proposal, 'saved');
    assert.equal(report.summary.passed, 4);
    assert.equal((await getStudioApp(appId)).definition.actions[actionId].steps[0].value.value, 8);
});

test('a failed test beyond the compact retry list is checked after the edit', async t => {
    const { createStudioApp } = require('../../../stores/studioAppStore');
    const original = appId;
    t.after(() => { appId = original; });
    const definition = emptyDefinition('Long checklist');
    definition.actions = { [actionId]: { kind: 'sequence', steps: [{ kind: 'set_variable', name: 'score', value: value(0) }] } };
    appId = (await createStudioApp({ userId: OWNER.id, organizationId: OWNER.organizationId, name: 'Checklist', definition })).id;
    for (let i = 0; i < 51; i++) {
        await defaultStore().upsertTest(appId, {
            kind: 'action', target: { actionId }, targetKey: actionId, name: 'Score ' + String(i).padStart(2, '0'),
            userId: OWNER.id, origin: 'ai', spec: { expect: [{ path: 'vars.score', op: 'is', value: i === 50 ? 9 : 8 }] },
        });
    }
    const events = await repair(call('all', 'app_run_tests', { tier: 'full', compact: true }), change(8), say('All fixed.'));
    const report = events('test_report').at(-1);
    assert.equal(report.summary.passed, 50);
    assert.equal(report.summary.failed, 1);
    assert.doesNotMatch(JSON.stringify(events('message')), /All fixed/);
});
