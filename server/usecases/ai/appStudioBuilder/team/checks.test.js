'use strict';
/**
 * The checks of the whole app at the end of a team run (./checks.mts): what each reports, and
 * whose part a finding is in. The builder's tools are stand-ins here.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/appStudioBuilder/team/checks.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runChecks, claimOfPath, claimOfNode, sameFindings, plannedScreens } = require('./checks.mts');
const { canonicalizeAppDefinition } = require('../../../../appStudio/canonicalize');

const def = () => canonicalizeAppDefinition({
    meta: { name: 'Shop' },
    screens: [
        { id: 'scr_orders', name: 'Orders', sections: [{ id: 'sec_orders', children: [{ id: 'cmp_grid', type: 'card', children: [{ id: 'cmp_inner', type: 'text', props: { text: 'x' } }] }] }] },
        { id: 'scr_stock', name: 'Stock', sections: [] },
    ],
    actions: { act_save: { kind: 'toast', message: 'Saved' } },
}).def;

/** The answers of the builder's tools, per tool name. */
const apply = (answers) => async (name) => (name in answers ? answers[name] : { error: `no stand-in for ${name}` });
const byId = (checks) => Object.fromEntries(checks.map((c) => [c.id, c]));

test('a finding is in the screen or the action its path or its component names; anything else is the app\'s own', () => {
    const d = def();
    assert.equal(claimOfPath(d, 'screens[1].sections[0].children[2].props.source'), 'screen:scr_stock');
    assert.equal(claimOfPath(d, 'actions.act_save.steps[0].tableId'), 'action:act_save');
    assert.equal(claimOfPath(d, 'actions.act_save'), 'action:act_save');
    assert.equal(claimOfPath(d, 'meta.name'), 'app');
    assert.equal(claimOfPath(d, 'codeComponents.Planner.props'), 'code:*');
    assert.equal(claimOfPath(d, 'codex'), 'app');
    assert.equal(claimOfPath(d, 'screens[9].name'), 'app', 'a screen that is not there');
    assert.equal(claimOfNode(d, 'cmp_inner'), 'screen:scr_orders', 'a component inside a container');
    assert.equal(claimOfNode(d, 'sec_orders'), 'screen:scr_orders');
    assert.equal(claimOfNode(d, 'cmp_nowhere'), 'app');
});

test('a clean app passes validation and the data check; code and tests with nothing to check are skipped, never passed', async () => {
    const out = await runChecks({ draft: { def: def(), dataModel: null }, builderRun: false, apply: apply({ app_dry_run: { ok: true, bindings: [], actions: [] }, app_list_tests: { ok: true, tests: [] } }) });
    assert.deepEqual(out.findings, []);
    assert.deepEqual(out.checks, [
        { id: 'validation', status: 'ok', count: 0 },
        { id: 'dry_run', status: 'ok', count: 0 },
        { id: 'code_build', status: 'skipped', count: 0, reason: 'none' },
        { id: 'tests', status: 'skipped', count: 0, reason: 'none' },
    ]);
});

test('each failure carries the part it is in: a binding its screen, a data step its action, the build the code, a test its action', async () => {
    const d = { ...def(), codeComponents: { Planner: { entry: 'components/Planner/index.tsx' } } };
    const out = await runChecks({
        draft: { def: d, dataModel: null }, builderRun: false,
        apply: apply({
            app_dry_run: { ok: false, bindings: [{ ok: false, nodeId: 'cmp_inner', prop: 'source', kind: 'records', error: 'unknown field total' }, { ok: true, nodeId: 'cmp_grid' }], actions: [{ actionId: 'act_save', step: 'create_record', ok: false, errors: ['writes field x which does not exist'] }] },
            app_code_list: { files: [], build: { status: 'error', diagnostics: [{ file: 'components/Planner/index.tsx', line: 4, message: 'Cannot find name Foo' }] } },
            app_list_tests: { ok: true, tests: [{ id: 't1' }] },
            app_run_tests: { ok: false, verdict: 'failed', failures: [{ test: 'saves an order', path: 'vars.total', actionId: 'act_save' }, { test: 'loose test', code: 'timeout' }] },
        }),
    });
    const checks = byId(out.checks);
    assert.deepEqual([checks.dry_run.status, checks.dry_run.count], ['failed', 2]);
    assert.deepEqual([checks.code_build.status, checks.tests.status, checks.tests.count], ['failed', 'failed', 2]);
    const found = out.findings.filter((f) => f.check !== 'validation');
    assert.deepEqual(found.map((f) => [f.check, f.claim]), [
        ['dry_run', 'screen:scr_orders'], ['dry_run', 'action:act_save'], ['code_build', 'code:*'], ['tests', 'action:act_save'], ['tests', 'tests:*'],
    ]);
    assert.match(found[0].text, /The records binding of cmp_inner\.source failed: unknown field total/);
    assert.match(found[2].text, /components\/Planner\/index\.tsx:4 Cannot find name Foo/);
    assert.equal(found[3].text, 'The test "saves an order" failed at vars.total', 'a failed test is told by its name and path, never by the value it read');
});

test('real test diagnostics identify their targets by testId, not by an action field or the display name', async () => {
    const { diagnostics } = require('../../../../appStudio/appTests/roundReport.mts');
    const tests = [
        { id: 'a', kind: 'action', target: { actionId: 'act_save' } },
        { id: 'b', kind: 'screen', target: { screenId: 'scr_orders' } },
        { id: 'c', kind: 'component', target: { component: 'Chart' } },
    ];
    const reports = tests.map(test => ({ ...test, name: 'Check CRM', revision: 1, status: 'failed',
        failures: [{ path: 'result', op: 'is', expected: 'private value', actual: 'private result' }] }));
    const out = await runChecks({ draft: { def: def(), dataModel: null }, builderRun: false, apply: apply({
        app_dry_run: { ok: true, bindings: [], actions: [] }, app_list_tests: { ok: true, tests },
        app_run_tests: { ok: false, verdict: 'failed', ...diagnostics(reports, true) },
    }) });
    const found = out.findings.filter(f => f.check === 'tests');
    assert.deepEqual(found.map(f => f.claim), ['action:act_save', 'screen:scr_orders', 'code:*']);
    assert.doesNotMatch(JSON.stringify(found), /private/);
});

test('the tests are the owner\'s: a builder\'s run skips them; a check that cannot run or ran nothing is skipped with its reason', async () => {
    const draft = { def: def(), dataModel: null };
    const called = [];
    const builder = await runChecks({ draft, builderRun: true, apply: async (name) => { called.push(name); return name === 'app_dry_run' ? { ok: true, bindings: [], actions: [] } : { error: 'x' }; } });
    assert.deepEqual(byId(builder.checks).tests, { id: 'tests', status: 'skipped', count: 0, reason: 'owner' });
    assert.ok(!called.includes('app_run_tests') && !called.includes('app_list_tests'));

    const broken = await runChecks({ draft, builderRun: false, apply: async (name) => { if (name === 'app_dry_run') throw new Error('database gone'); return name === 'app_list_tests' ? { tests: [{ id: 't' }] } : { ok: false, verdict: 'not_run', failures: [] }; } });
    assert.deepEqual(byId(broken.checks).dry_run, { id: 'dry_run', status: 'skipped', count: 0, reason: 'error' });
    assert.deepEqual(byId(broken.checks).tests, { id: 'tests', status: 'skipped', count: 0, reason: 'none' }, 'a round in which no test ran proves nothing');
});

test('a definition that does not validate reports each error in its part', async () => {
    const d = def();
    d.actions.act_nav = { kind: 'navigate', screenId: 'scr_gone' };
    const out = await runChecks({ draft: { def: d, dataModel: null }, builderRun: true, apply: apply({ app_dry_run: { ok: true, bindings: [], actions: [] } }) });
    assert.equal(byId(out.checks).validation.status, 'failed');
    assert.ok(out.findings.some((f) => f.check === 'validation' && f.claim === 'action:act_nav' && /scr_gone/.test(f.text)), JSON.stringify(out.findings));
});

test('the same findings in another order are the same round', () => {
    const a = [{ check: 'dry_run', claim: 'action:x', text: 'one' }, { check: 'tests', claim: 'tests:*', text: 'two' }];
    assert.equal(sameFindings(a, [...a].reverse()), true);
    assert.equal(sameFindings(a, [a[0]]), false);
});

test('the planned screens: a run with a plan checks that each of its screens exists and holds a component, each gap in its screen\'s part', async () => {
    const plan = { summary: '', contract: '', leftOut: [], agents: [
        { id: 'build_orders', kind: 'build', title: 'Orders', brief: '', after: [], screens: [{ name: 'Orders', id: 'scr_orders' }, { name: 'Stock', id: 'scr_stock' }, { name: 'Dashboard', id: 'scr_gone' }] },
    ] };
    const out = await runChecks({ draft: { def: def(), dataModel: null }, builderRun: true, plan, apply: apply({ app_dry_run: { ok: true, bindings: [], actions: [] } }) });
    assert.deepEqual(out.checks.map((c) => c.id), ['validation', 'planned_screens', 'dry_run', 'code_build', 'tests']);
    assert.deepEqual(byId(out.checks).planned_screens, { id: 'planned_screens', status: 'failed', count: 2 });
    assert.deepEqual(out.findings.filter((f) => f.check === 'planned_screens').map((f) => [f.claim, f.text]), [
        ['screen:scr_stock', 'The planned screen "Stock" has no components.'],
        ['screen:scr_gone', 'The planned screen "Dashboard" does not exist.'],
    ]);
    assert.deepEqual(plannedScreens({ ...plan, agents: [{ ...plan.agents[0], screens: [{ name: 'Orders', id: 'scr_orders' }] }] }, def()).result, { id: 'planned_screens', status: 'ok', count: 0 });
    assert.equal(plannedScreens(null, def()), null, 'a run without a plan has no such check');
    assert.equal(plannedScreens({ ...plan, agents: [{ id: 'data', kind: 'data', title: 'Data', brief: '', after: [], screens: [] }] }, def()), null);
});
