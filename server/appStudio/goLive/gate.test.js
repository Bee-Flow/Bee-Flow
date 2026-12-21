'use strict';

/**
 * The check before publication (goLive/gate.mts) over an in-memory world: the access contract,
 * dropped names, the tests of the round, the policy, four eyes and the baseline of an app that
 * existed before the check shipped.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/gate.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { goLiveGate, previewGoLive, setAppPolicy, requestFullRound, askForSecondPerson, gather, roundRequest } = require('./gate.mts');
const { rollbackAccessGate, askForRollbackSecondPerson } = require('./rollbackGate.mts');
const { runAsRound } = require('./runAsRound.mts');
const { buildStateOf } = require('./gateReaders.mts');
const { codeBuildRefusal } = require('../code/publishGate.mts');
const { variant, gateWorld, publishThrough, sampleModel, testRow, report } = require('./goLive.testkit');

const widerSales = () => variant((_d, m) => { m.tables[0].access.roles.sales.read = 'all'; });
const keysOf = (answer) => answer.body.goLive.missingAcks;

test('under block a wider table class waits for a second person; the owner alone cannot pass it', async () => {
    const w = gateWorld({ state: { policy: 'block' } });
    const v = widerSales();
    const first = await publishThrough(goLiveGate, w, v.def, { acks: [] });
    w.model = v.model;
    const own = await publishThrough(goLiveGate, w, v.def, { acks: ['table_wider:sales:orders.read'] });
    assert.equal(own.status, 409);
    assert.equal(own.body.code, 'golive.needs_second_person');
    assert.deepEqual(keysOf(own), ['table_wider:sales:orders.read']);
    assert.equal(first.ok, true, 'the unchanged model passes');
    w.second = ['table_wider:sales:orders.read'];
    const four = await publishThrough(goLiveGate, w, v.def);
    assert.equal(four.ok, true);
    assert.equal(w.audits.at(-1).details.acks.table_wider, 1);
});

test('a lost action, a changed role mapping and a new mail step in a public action are three lines with three acknowledgements', async () => {
    const w = gateWorld();
    const v = variant((d, m) => {
        d.screens[0].sections[0].children[1].visibleToRoles = ['manager'];
        m.roleMapping.default = 'manager';
        d.actions.act_intake.steps.push({ kind: 'send_email', to: { kind: 'static', value: 'desk@example.test' }, subject: { kind: 'static', value: 'New' } });
    });
    w.model = v.model;
    const answer = await publishThrough(goLiveGate, w, v.def);
    assert.equal(answer.body.code, 'golive.needs_ack');
    const keys = keysOf(answer);
    assert.ok(keys.includes('action_lost:sales:act_approve'), keys.join());
    assert.ok(keys.includes('role_mapping_changed:-:default'), keys.join());
    assert.ok(keys.includes('effect_added:public:act_intake:mail'), keys.join());
    const partial = await publishThrough(goLiveGate, w, v.def, { acks: ['action_lost:sales:act_approve'] });
    assert.equal(partial.ok, false, 'each line needs its own acknowledgement');
    assert.equal((await publishThrough(goLiveGate, w, v.def, { acks: keys })).ok, true);
});

test('a screen that existed at the last publication disappears only with a reason, which is kept', async () => {
    const w = gateWorld();
    const v = variant((d) => { d.screens = d.screens.filter((s) => s.id !== 'scr_admin'); });
    const without = await publishThrough(goLiveGate, w, v.def, { acks: ['screen_lost:manager:scr_admin'] });
    assert.equal(without.body.code, 'golive.needs_reason');
    assert.deepEqual(without.body.goLive.missingReasons, [{ kind: 'screen', name: 'scr_admin' }]);
    const reasons = [{ kind: 'screen', name: 'scr_admin', reason: 'merged into Orders' }];
    const ok = await publishThrough(goLiveGate, w, v.def, { acks: ['screen_lost:manager:scr_admin'], reasons });
    assert.equal(ok.ok, true);
    assert.deepEqual(w.removedNames, reasons);
});

test('under off a widening still asks one acknowledgement, and no round starts', async () => {
    const w = gateWorld({ sharedGroups: [] });
    w.orgMinimum = null;
    // An app only its owner opens: no organisation, no groups.
    const v = widerSales();
    w.model = v.model;
    const app = { id: 'app_1', userId: 'owner', organizationId: null, sharedGroups: [], isPublished: true, publishedDefinition: w.published };
    w.tests = [testRow('t_a', 'approve', 'act_approve')];
    const answer = await goLiveGate({ app, def: v.def, actorId: 'owner', acks: [] }, w.deps);
    assert.equal(answer.body.goLive.policy.policy, 'off');
    assert.deepEqual(keysOf(answer), ['table_wider:sales:orders.read']);
    assert.equal(w.roundRuns, 0);
    const started = Date.now();
    const passed = await goLiveGate({ app, def: v.def, actorId: 'owner', acks: ['table_wider:sales:orders.read'] }, w.deps);
    assert.equal(passed.ok, true);
    assert.ok(Date.now() - started < 1000, 'the static check under off stays well under a second');
    // Without a report, the publication still keeps its tests: a new and a changed test have their line.
    await passed.after();
    assert.equal(w.snapshot.reportId, null);
    w.tests = [testRow('t_a', 'approve', 'act_approve', 2), testRow('t_b', 'intake', 'act_intake')];
    const view = await previewGoLive({ app: { ...app, publishedDefinition: v.def }, def: v.def, actorId: 'owner' }, w.deps);
    assert.deepEqual(view.impact.sections.tests.map((c) => c.text), ['Changed: the test “approve”', 'New: the test “intake”']);
});

test('a change to action A runs the test of untouched action B too; red asks one acknowledgement under warn and a second person under block', async () => {
    const tests = [testRow('t_a', 'approve sets status', 'act_approve'), testRow('t_b', 'intake writes a note', 'act_intake', 3)];
    const v = variant((d) => { d.actions.act_approve.steps[0].values.status = { kind: 'static', value: 'done' }; });
    for (const policy of ['warn', 'block']) {
        const w = gateWorld({ tests, state: { policy }, roundResult: report('failed', [{ ...tests[0], status: 'passed' }, { ...tests[1], status: 'failed' }]) });
        const waiting = await publishThrough(goLiveGate, w, v.def);
        assert.equal(waiting.status, 202);
        assert.equal(waiting.body.code, 'golive.pending');
        await Promise.all(w.rounds);
        const saved = w.reports.at(-1);
        assert.deepEqual(saved.report.tests.map((t) => [t.id, t.revision, t.status]), [['t_a', 1, 'passed'], ['t_b', 3, 'failed']]);
        assert.equal(w.resumed, 0, 'a red round never publishes by itself');
        const red = await publishThrough(goLiveGate, w, v.def);
        assert.equal(red.body.code, policy === 'warn' ? 'golive.needs_ack' : 'golive.needs_second_person');
        assert.deepEqual(keysOf(red), ['tests_red']);
        const owner = await publishThrough(goLiveGate, w, v.def, { acks: ['tests_red'] });
        assert.equal(owner.ok, policy === 'warn');
        assert.equal(w.roundRuns, 1, 'the red report of the same fingerprint is reused');
    }
});

test('infra and not_run neither block nor pass: the publication waits and goes on when the round is green', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, roundResult: report('passed', tests) });
    const v = variant((d) => { d.meta.name = 'Orders 2'; });
    const answer = await publishThrough(goLiveGate, w, v.def);
    assert.equal(answer.status, 202);
    assert.equal(answer.body.goLive.round.verdict, 'running');
    await Promise.all(w.rounds);
    assert.equal(w.resumed, 1, 'the green round continues the publication');
    const again = await publishThrough(goLiveGate, w, v.def);
    assert.equal(again.ok, true);
    assert.equal(w.roundRuns, 1);
});

test('before any round the check says publishing runs the tests, never that they still run', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests });
    const v = variant((d) => { d.meta.name = 'Orders 2b'; });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: w.published };
    const idle = await previewGoLive({ app, def: v.def, actorId: 'owner' }, w.deps);
    assert.equal(idle.round.verdict, 'not_run');
    const line = idle.lines.find((l) => l.key === 'tests_pending');
    assert.equal(line.code, 'tests_not_run');
    assert.equal(line.msg.key, 'studio_golive.tests_not_run');
    assert.equal(idle.sentenceMsg.key, 'studio_golive.sentence_wait_start');
    w.running = true;
    const busy = await previewGoLive({ app, def: v.def, actorId: 'owner' }, w.deps);
    assert.equal(busy.lines.find((l) => l.key === 'tests_pending').code, 'tests_running');
    assert.equal(busy.sentenceMsg.key, 'studio_golive.sentence_wait_running');
});

test('"Run all" of every test is the round of the draft: the check shows its result with its time and publishing reuses it', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve'), testRow('t_b', 'intake', 'act_intake')];
    const w = gateWorld({ tests });
    const v = variant((d) => { d.meta.name = 'Orders 2c'; });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: w.published };
    const ran = report('passed', tests);
    const out = await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => ({ ok: true, ...ran }), w.deps);
    assert.equal(out.verdict, 'passed');
    w.reports[0].createdAt = '2026-12-11T06:01:00.000Z';
    const view = await previewGoLive({ app, def: v.def, actorId: 'owner' }, w.deps);
    assert.equal(view.round.verdict, 'passed');
    assert.equal(view.round.at, '2026-12-11T06:01:00.000Z');
    assert.deepEqual([view.round.passed, view.round.total], [2, 2]);
    assert.equal(view.lines.some((l) => l.key === 'tests_pending'), false);
    assert.equal((await publishThrough(goLiveGate, w, v.def)).ok, true);
    assert.equal(w.roundRuns, 0, 'no second round for the same version');
});

test('a first publication lists what goes live as new, never as changed', async () => {
    const w = gateWorld({});
    const v = variant((d) => { d.theme = { primary: '#123456' }; d.homeScreenId = d.screens[0].id; });
    const view = await previewGoLive({ app: { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: null }, def: v.def, actorId: 'owner' }, w.deps);
    assert.equal(view.firstPublication, true);
    assert.ok(view.impact.changes.length > 0);
    assert.deepEqual(view.impact.changes.filter((c) => c.change !== 'added').map((c) => c.text), []);
});

test('a later red run of the same version is not hidden behind an earlier green one', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests });
    const v = variant((d) => { d.meta.name = 'Orders 2f'; });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: w.published };
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => report('passed', tests), w.deps);
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => report('failed', tests), w.deps);
    w.reports[0].createdAt = '2026-12-11T06:01:00.000Z';
    w.reports[1].createdAt = '2026-12-11T06:20:00.000Z';
    const view = await previewGoLive({ app, def: v.def, actorId: 'owner' }, w.deps);
    assert.equal(view.round.verdict, 'failed');
    assert.ok(view.lines.some((l) => l.key === 'tests_red'));
});

test('a run of another version of the draft, or of other tests than the app has, is not kept as the round', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests });
    const v = variant((d) => { d.meta.name = 'Orders 2g'; });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: w.published, definitionVersion: 7 };
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => ({ ...report('passed', tests), definitionVersion: 8 }), w.deps);
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => report('passed', [{ ...tests[0], revision: tests[0].revision + 1 }]), w.deps);
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => report('passed', [...tests, testRow('t_x', 'gone', 'act_approve')]), w.deps);
    assert.equal(w.reports.length, 0);
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => ({ ...report('passed', tests), definitionVersion: 7 }), w.deps);
    assert.equal(w.reports.length, 1);
});

test('the test copy\'s job and the round\'s own version both guard the report: either one stale keeps none and ends the waiting publication', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const v = variant((d) => { d.meta.name = 'Orders 2h'; });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: null, definitionVersion: 7 };
    /** One round's end as the go-live job hands it over: `current` is what its `stillCurrent` reads, `change` what moved meanwhile. */
    async function endRound({ current, version = 7, change = () => {} }) {
        const w = gateWorld({ tests });
        const c = await gather({ app: { ...app, publishedDefinition: w.published }, def: v.def, actorId: 'owner' }, w.deps);
        w.waiting.set('app_1', async () => ({ ok: true }));
        change(w);
        const req = roundRequest(c, 'owner', w.deps, { stillCurrent: async () => current });
        await req.onResult({ ...report('passed', tests), definitionVersion: version });
        return { kept: w.reports.filter((r) => r.tier === 'full').length, settled: w.settled.map((e) => e.state) };
    }
    // The app was read again and is no longer what was checked (the job's own guard).
    assert.deepEqual(await endRound({ current: false }), { kept: 0, settled: ['refused'] });
    // The app reads the same, but the run itself read another version, other tests or another data model (./roundVersion.mts).
    assert.deepEqual(await endRound({ current: true, version: 8 }), { kept: 0, settled: ['refused'] });
    assert.deepEqual(await endRound({ current: true, change: (w) => { w.model = variant((_d, m) => { m.tables[0].name = 'Moved'; }).model; } }), { kept: 0, settled: ['refused'] });
    // Both agree: the report is kept under the fingerprint, and the waiting publication goes on.
    assert.deepEqual(await endRound({ current: true }), { kept: 1, settled: ['published'] });
});

test('a red round names the tests that failed', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve'), { ...testRow('t_b', 'two tickets', 'act_intake'), status: 'failed' }];
    const w = gateWorld({ tests });
    const v = variant((d) => { d.meta.name = 'Orders 2d'; });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: w.published };
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => ({ ...report('failed', tests), tests: report('failed', tests).tests.map((t) => ({ ...t, status: t.id === 't_b' ? 'failed' : 'passed' })) }), w.deps);
    const view = await previewGoLive({ app, def: v.def, actorId: 'owner' }, w.deps);
    const red = view.lines.find((l) => l.key === 'tests_red');
    assert.equal(red.msg.key, 'studio_golive.tests_failed_named');
    assert.deepEqual(red.msg.values.names, ['two tickets']);
    assert.match(red.text, /two tickets/);
});

test('a run while a round runs, or a run that left tests out, is not kept as the round', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: w.published };
    const v = variant((d) => { d.meta.name = 'Orders 2e'; });
    w.running = true;
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => report('passed', tests), w.deps);
    w.running = false;
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => ({ verdict: 'passed', tests: [{ id: 't_a', status: 'not_run' }] }), w.deps);
    await runAsRound({ app, def: v.def, actorId: 'owner' }, async () => ({ error: 'nope' }), w.deps);
    assert.equal(w.reports.length, 0);
});

test('a second check of the same app does not start next to the first', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests });
    w.running = true;
    const v = variant((d) => { d.meta.name = 'Orders 3'; });
    const answer = await publishThrough(goLiveGate, w, v.def);
    assert.equal(answer.status, 202);
    assert.equal(w.roundRuns, 0);
});

test('the same fingerprint reuses the report, also after a new release of the platform', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve', 2)];
    const w = gateWorld({ tests, roundResult: report('passed', tests) });
    const v = variant((d) => { d.meta.name = 'Orders 4'; });
    await publishThrough(goLiveGate, w, v.def);
    await Promise.all(w.rounds);
    w.platform = 'v2';
    const view = await previewGoLive({ app: { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: w.published }, def: v.def, actorId: 'owner' }, w.deps);
    assert.equal(view.round.verdict, 'passed');
    assert.equal(view.round.reportId, w.reports[0].id);
    assert.equal((await publishThrough(goLiveGate, w, v.def)).ok, true);
    assert.equal(w.roundRuns, 1);
    assert.equal(w.snapshot.reportId, w.reports[0].id, 'the publication names its report');
});

test('a test that existed at the last publication and is gone asks an acknowledgement', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, roundResult: report('passed', tests) });
    w.reports.push({ id: 'glr_prev', fingerprint: 'old', verdict: 'passed', report: { tests: [{ id: 't_a', name: 'approve', revision: 1 }, { id: 't_gone', name: 'intake', revision: 4 }] } });
    w.snapshot.reportId = 'glr_prev';
    const v = variant((d) => { d.meta.name = 'Orders 5'; });
    const answer = await publishThrough(goLiveGate, w, v.def);
    assert.deepEqual(keysOf(answer), ['test_removed:t_gone']);
    const acks = ['test_removed:t_gone'];
    assert.equal((await publishThrough(goLiveGate, w, v.def, { acks })).status, 202, 'acknowledged, it waits for its round');
    await Promise.all(w.rounds);
    assert.equal(w.resumed, 1);
    assert.equal((await publishThrough(goLiveGate, w, v.def, { acks })).ok, true);
});

test('the publication audit gets codes and counts, never a value', async () => {
    const w = gateWorld();
    const v = widerSales();
    w.model = v.model;
    await publishThrough(goLiveGate, w, v.def, { acks: ['table_wider:sales:orders.read'] });
    const { event, details } = w.audits.at(-1);
    assert.equal(event, 'studio_app_golive_passed');
    assert.deepEqual(details.acks, { table_wider: 1 });
    assert.equal(details.codes.table_wider, 1);
    assert.ok(!JSON.stringify(details).includes('orders.read'), 'no subject, no value');
});

test('an app that existed before the check: the first check records the baseline without asking; the second holds it to it', async () => {
    for (const policy of ['warn', 'block']) {
        const w = gateWorld({ state: { preexisting: true, policy } });
        const v = widerSales();
        w.model = v.model;
        const first = await publishThrough(goLiveGate, w, v.def);
        assert.equal(first.ok, true);
        assert.equal(first.judgement.outcome, 'baseline');
        assert.ok(first.judgement.lines.every((l) => l.need === 'info'));
        const baseline = w.reports.at(-1);
        assert.equal(baseline.tier, 'baseline');
        assert.ok(baseline.report.contract.roles.sales, 'the baseline holds the access contract');
        assert.equal(baseline.report.fingerprint, baseline.fingerprint);
        assert.ok(w.state.baselineAt);
        const wider = variant((_d, m) => { m.tables[0].access.roles.sales.read = 'all'; m.tables[0].access.roles.sales.update = 'all'; });
        w.model = wider.model;
        const asked = await publishThrough(goLiveGate, w, wider.def);
        assert.equal(asked.body.code, policy === 'warn' ? 'golive.needs_ack' : 'golive.needs_second_person');
        assert.deepEqual(keysOf(asked), ['table_wider:sales:orders.update']);
        const second = await publishThrough(goLiveGate, w, wider.def, { acks: ['table_wider:sales:orders.update'] });
        assert.equal(second.ok, policy === 'warn', 'under block the owner alone does not pass it');
    }
});

test('an app made after the check shipped gets no exemption at its first publication', async () => {
    const w = gateWorld({ published: false });
    const v = variant();
    const answer = await publishThrough(goLiveGate, w, v.def);
    assert.equal(answer.body.code, 'golive.needs_ack');
    // What goes live is one summary with one acknowledgement, not a box per screen, action and table.
    const [shown] = keysOf(answer);
    assert.match(shown, /^first_publication:[0-9a-f]{16}$/);
    assert.equal(keysOf(answer).length, 1);
    const summary = answer.body.goLive.lines.find((l) => l.code === 'first_publication');
    assert.equal(summary.msg.key, 'studio_golive.first_publication');
    assert.deepEqual(summary.msg.values.who.map((m) => [m.key, m.values?.name]), [
        ['studio_golive.role_named', 'Manager'], ['studio_golive.role_named', 'Sales'], ['studio_golive.role_public', undefined],
    ]);
    assert.equal(w.state.baselineAt, null);
    // The acknowledgement is bound to what was shown: a draft that opens one more public page asks again.
    const wider = variant((d) => { d.publicAccess.screenIds.push('scr_orders'); });
    const refused = await publishThrough(goLiveGate, w, wider.def, { acks: [shown] });
    assert.equal(refused.ok, false);
    assert.notEqual(keysOf(refused)[0], shown);
    const passed = await publishThrough(goLiveGate, w, v.def, { acks: [shown] });
    assert.equal(passed.ok, true);
    // The audit counts the lines the summary stands for, per kind.
    const audit = w.audits.find((a) => a.event === 'studio_app_golive_passed');
    assert.ok(audit.details.acks.screen_reached > 1, JSON.stringify(audit.details.acks));
    assert.equal(audit.details.acks.first_publication, undefined);
});

test('a person lowers the app policy and the lowering is audited; no AI tool names the policy at all', async () => {
    const w = gateWorld({ state: { policy: 'block' } });
    const app = { id: 'app_1', userId: 'owner', name: 'Orders', organizationId: 'org_1' };
    const out = await setAppPolicy(app, 'warn', 'owner', w.deps);
    assert.deepEqual([out.ok, out.policy, out.lowered, w.state.policy], [true, 'warn', true, 'warn']);
    assert.deepEqual(w.audits.at(-1), { event: 'studio_app_golive_policy_changed', details: { from: 'block', to: 'warn', lowered: true } });
    const { TOOL_SCHEMAS } = require('../builderTools/schemas');
    const { STUDIO_TOOLS } = require('../mcpStudioTools');
    const text = JSON.stringify([TOOL_SCHEMAS, STUDIO_TOOLS.map((t) => t.inputSchema || t.parameters || t)]);
    assert.ok(!/golive_?policy|"policy"/i.test(text), 'no builder or MCP tool takes the check policy');
});

test('a red build blocks, and nothing acknowledges it', async () => {
    const w = gateWorld();
    w.build = 'red';
    const answer = await publishThrough(goLiveGate, w, variant().def, { acks: ['build_red'] });
    assert.equal(answer.body.code, 'golive.blocked');
});

/** A round that stays running until the test lets it end. */
function heldRound(w) {
    let release = () => {};
    w.deps.startRound = async (req) => {
        w.running = true;
        w.roundRuns += 1;
        const done = new Promise((r) => { release = r; }).then(async () => { await req.onResult(w.roundResult); w.running = false; });
        w.rounds.push(done);
        return { started: true, jobId: `job_${w.roundRuns}`, done };
    };
    return () => release();
}

test('a publication refused for an acknowledgement starts no round; the one that acknowledges waits and goes on with its own answers', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, roundResult: report('passed', tests) });
    const v = widerSales();
    w.model = v.model;
    const refused = await publishThrough(goLiveGate, w, v.def);
    assert.equal(refused.body.code, 'golive.needs_ack');
    assert.equal(w.roundRuns, 0, 'a refused publication starts nothing');
    const waiting = await publishThrough(goLiveGate, w, v.def, { acks: ['table_wider:sales:orders.read'] });
    assert.equal(waiting.status, 202);
    await Promise.all(w.rounds);
    assert.equal(w.resumed, 1);
    assert.deepEqual(w.resumedWith, ['table_wider:sales:orders.read'], 'the continuation is the request that was told to wait');
});

test('a publication that waits for a round started by "Run every test" goes on when that round is green', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, roundResult: report('passed', tests) });
    const release = heldRound(w);
    const v = variant((d) => { d.meta.name = 'Orders 6'; });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: true, publishedDefinition: w.published };
    assert.equal((await requestFullRound({ app, def: v.def, actorId: 'owner' }, w.deps)).started, true);
    const waiting = await publishThrough(goLiveGate, w, v.def);
    assert.equal(waiting.status, 202);
    assert.equal(waiting.body.goLive.round.verdict, 'running');
    assert.equal(w.roundRuns, 1, 'no second round next to the first');
    release();
    await Promise.all(w.rounds);
    assert.equal(w.resumed, 1);
});

test('a newer waiting publication replaces the older one, and a red round drops it', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, roundResult: report('failed', tests) });
    const release = heldRound(w);
    const v = variant((d) => { d.meta.name = 'Orders 7'; });
    await publishThrough(goLiveGate, w, v.def);
    await publishThrough(goLiveGate, w, v.def);
    assert.equal(w.waiting.size, 1);
    release();
    await Promise.all(w.rounds);
    assert.equal(w.resumed, 0);
    assert.equal(w.waiting.size, 0);
});

test('the waiting publication says how it ended: published after a green round, refused after a red one', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const green = gateWorld({ tests, roundResult: report('passed', tests) });
    await publishThrough(goLiveGate, green, variant((d) => { d.meta.name = 'Orders 9'; }).def);
    await Promise.all(green.rounds);
    assert.deepEqual(green.settled, [{ appId: 'app_1', state: 'published', msg: { key: 'studio_golive.waiting_published' }, publishedVersion: 8 }]);
    const red = gateWorld({ tests, roundResult: report('failed', tests) });
    await publishThrough(goLiveGate, red, variant((d) => { d.meta.name = 'Orders 10'; }).def);
    await Promise.all(red.rounds);
    assert.equal(red.resumed, 0);
    assert.deepEqual(red.settled.map((e) => [e.state, e.msg.key]), [['refused', 'studio_golive.waiting_tests_failed']]);
});

/** A draft with a code component whose pinned build is green but older than its inputs, and the code gate's own answer about it. */
function staleCode() {
    const def = { ...variant((d) => { d.meta.name = 'Orders 11'; }).def, codeComponents: { Chart: {} }, code: { build: 'b_older' } };
    const store = { getBuild: async () => ({ status: 'ok' }) };
    const gate = (input) => codeBuildRefusal({ ...input, dataModel: {}, store });
    return { def, gate };
}

test('a waiting publication that the code gate refuses on the way (a stale build) keeps the sentence why', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, roundResult: report('passed', tests) });
    const { def, gate } = staleCode();
    // What publishing again answers: setAppAudience's refusal (appAudience.js) with the code gate's real body.
    const refusal = await gate({ appId: 'app_1', ownerId: 'owner', def });
    assert.equal(refusal.body.code, 'code.build_stale');
    w.resumeAnswer = { ok: false, status: refusal.status, body: refusal.body };
    await publishThrough(goLiveGate, w, def);
    await Promise.all(w.rounds);
    const [end] = w.settled;
    const why = end.msg.values.reason;
    assert.deepEqual([end.state, end.msg.key], ['refused', 'studio_golive.waiting_refused']);
    // The code gate's own sentence when it carries one as a key, else the check's sentence of that build.
    assert.ok(['studio_golive.build_stale', 'studio_code.publish_build_stale'].includes(why.key), why.key);
});

test('a waiting publication whose round ends without a verdict ends too, and says the check could not run', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests });
    w.deps.startRound = async (req) => { const done = req.onLost(); w.rounds.push(done); return { started: true, jobId: 'job_lost', done }; };
    const answer = await publishThrough(goLiveGate, w, variant((d) => { d.meta.name = 'Orders 12'; }).def);
    assert.equal(answer.status, 202);
    await Promise.all(w.rounds);
    assert.equal(w.resumed, 0);
    assert.deepEqual(w.settled.map((e) => [e.state, e.msg]), [['refused', { key: 'studio_golive.waiting_round_broken' }]]);
});

test('the check lists a build that publishing would refuse, so Publish waits for it', async () => {
    const w = gateWorld();
    const { def, gate } = staleCode();
    w.deps.buildState = (app, d) => buildStateOf(app, d, gate);
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: true, publishedDefinition: w.published };
    const view = await previewGoLive({ app, def, actorId: 'owner' }, w.deps);
    assert.deepEqual(view.lines.filter((l) => l.code.startsWith('build_')).map((l) => [l.key, l.need, l.msg.key]), [['build_stale', 'fix', 'studio_golive.build_stale']]);
    assert.equal(view.outcome, 'blocked');
    assert.equal(await buildStateOf(app, w.published, gate), null, 'an app without code has no build line');
});

test('under block a second person is asked about a red round; keys that are no line now are refused', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, state: { policy: 'block' }, roundResult: report('failed', tests) });
    const v = variant((d) => { d.meta.name = 'Orders 8'; });
    await publishThrough(goLiveGate, w, v.def);
    await Promise.all(w.rounds);
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: true, publishedDefinition: w.published };
    const asked = await askForSecondPerson({ app, def: v.def, actorId: 'owner' }, ['tests_red'], w.deps);
    assert.equal(asked.ok, true);
    assert.deepEqual(w.asked.at(-1).keys, ['tests_red']);
    const none = await askForSecondPerson({ app, def: v.def, actorId: 'owner' }, ['table_wider:sales:orders.read'], w.deps);
    assert.deepEqual([none.ok, none.code], [false, 'golive.nothing_to_ask']);
    assert.equal(w.asked.length, 1);
});

test('the publication snapshot names the version of the draft that went live', async () => {
    const w = gateWorld();
    assert.equal((await publishThrough(goLiveGate, w, variant().def)).ok, true);
    assert.equal(w.snapshot.publishedVersion, 7);
});

test('a later red report needs a new review, and a changed test revision retires the approval and the waiting publish', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, state: { policy: 'block' }, roundResult: report('failed', tests) });
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: true, publishedDefinition: w.published };
    const input = { app, def: variant().def, actorId: 'owner' };
    const { fingerprint } = await requestFullRound(input, w.deps);
    await Promise.all(w.rounds);
    const expected = { ...input, expectedFingerprint: fingerprint };
    const keys = ['tests_red'];
    assert.equal((await askForSecondPerson(expected, keys, w.deps)).ok, true);
    w.deps.secondAcks = async (_, subject) => subject === w.asked[0].subject ? keys : [];
    assert.equal((await goLiveGate(expected, w.deps)).ok, true);
    await requestFullRound(input, w.deps);
    await Promise.all(w.rounds);
    assert.equal((await goLiveGate(expected, w.deps)).body.code, 'golive.needs_second_person');
    w.tests[0].revision += 1;
    assert.equal((await askForSecondPerson(expected, keys, w.deps)).code, 'golive.release_changed');
    assert.equal((await goLiveGate(expected, w.deps)).body.code, 'golive.release_changed');
    assert.equal(w.asked.length, 1);
    assert.equal(w.roundRuns, 2);
});

test('under block each data model change a publication takes live is a line a second person acknowledges, by the part it names', async () => {
    const { registerImpactSection } = require('./impact.mts');
    const { dataModelSection } = require('../dataModelImpact.mts');
    registerImpactSection('dataModel', dataModelSection);
    const measure = (fn) => ({ ...sampleModel(), measures: [{ id: 'msr_rev', key: 'revenue', name: 'Revenue', table: 'orders', agg: { fn, field: 'amount' } }] });
    for (const policy of ['warn', 'block']) {
        const w = gateWorld({ state: { policy } });
        w.snapshot.dataModel = measure('sum');
        w.model = measure('avg');
        const answer = await publishThrough(goLiveGate, w, variant().def);
        if (policy === 'warn') {
            assert.equal(answer.ok, true, 'under warn a data model change asks nothing extra');
            continue;
        }
        const lines = answer.body.goLive.lines.filter((l) => l.code === 'model_change');
        assert.deepEqual(lines.map((l) => [l.key, l.need, l.text]), [['model_change:model:measure:msr_rev', 'ack', 'Changed: the measure “Revenue”']]);
        w.second = ['model_change:model:measure:msr_rev'];
        assert.equal((await publishThrough(goLiveGate, w, variant().def)).ok, true);
    }
});

test('making an older version live that gives more access asks as a publication does; one that widens nothing is one click', async () => {
    const w = gateWorld();
    const wider = variant((d) => { d.publicAccess.screenIds.push('scr_orders'); });
    const app = { id: 'app_1', userId: 'owner', name: 'Orders', organizationId: 'org_1', sharedGroups: [], isPublished: true, publishedDefinition: w.published };
    const input = (def, acks = []) => ({ app, actorId: 'owner', snapshotId: 'v_old', liveDef: w.published, liveModel: sampleModel(), def, model: sampleModel(), acks });
    assert.equal(await rollbackAccessGate(input(w.published), w.deps), null, 'the same access: no question');
    const asked = await rollbackAccessGate(input(wider.def), w.deps);
    assert.equal(asked.status, 409);
    assert.equal(asked.body.code, 'golive.needs_ack');
    const keys = asked.body.goLive.missingAcks;
    assert.ok(keys.length > 0);
    assert.equal(await rollbackAccessGate(input(wider.def, keys), w.deps), null, 'acknowledged');
    // Under block the owner alone does not pass it: a second person acknowledges the same lines.
    w.state.policy = 'block';
    const blocked = await rollbackAccessGate(input(wider.def, keys), w.deps);
    assert.equal(blocked.status, 409);
    const { subject } = blocked.body.goLive;
    assert.equal((await askForRollbackSecondPerson(input(wider.def), keys, w.deps)).ok, true);
    assert.equal(w.asked.at(-1).subject, subject);
    w.deps.secondAcks = async (_, current) => current === subject ? keys : [];
    assert.equal(await rollbackAccessGate(input(wider.def, keys), w.deps), null);
    for (const change of [
        { app: { ...app, sharedGroups: ['other_group'] } },
        { app: { ...app, organizationId: 'other_org' } },
        { model: { ...sampleModel(), modelVersion: 2 } },
        { liveDef: { ...w.published, meta: { name: 'Updated' } } },
    ]) {
        const fresh = await rollbackAccessGate({ ...input(wider.def, keys), ...change }, w.deps);
        assert.equal(fresh.body.code, 'golive.needs_second_person');
        assert.notEqual(fresh.body.goLive.subject, subject);
    }
});

test('the check\'s own round keeps its report only for the version it ran on', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const v = variant((d) => { d.screens[0].name = 'Orders now'; });
    // The draft was saved again while the round ran: the run read version 8, the fingerprint version 7.
    const moved = gateWorld({ tests, roundResult: { ...report('passed', tests), definitionVersion: 8 } });
    await publishThrough(goLiveGate, moved, v.def);
    await Promise.all(moved.rounds);
    assert.equal(moved.roundRuns, 1);
    assert.deepEqual(moved.reports.filter((r) => r.tier === 'full'), [], 'no report names a version the run did not read');
    assert.equal(moved.resumed, 0, 'and nothing is published on it');
    // A test changed during the round: the same.
    const changed = gateWorld({ tests, roundResult: report('passed', [{ ...tests[0], revision: 2 }]) });
    await publishThrough(goLiveGate, changed, v.def);
    await Promise.all(changed.rounds);
    assert.deepEqual(changed.reports.filter((r) => r.tier === 'full'), []);
    // The round of this very version keeps its report.
    const same = gateWorld({ tests, roundResult: { ...report('passed', tests), definitionVersion: 7 } });
    await publishThrough(goLiveGate, same, v.def);
    await Promise.all(same.rounds);
    assert.equal(same.reports.filter((r) => r.tier === 'full').length, 1);
});

test('approving a screen baseline changes the fingerprint, so the next check is a new round; no baselines keep the old fingerprint', async () => {
    const tests = [testRow('t_a', 'approve', 'act_approve')];
    const w = gateWorld({ tests, state: { policy: 'warn' }, roundResult: report('failed', tests) });
    let approved = null;
    w.deps.baselinesHash = async () => approved;
    const v = variant((d) => { d.meta.name = 'Orders 9'; });
    await publishThrough(goLiveGate, w, v.def);
    await Promise.all(w.rounds);
    assert.equal(w.roundRuns, 1);
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', publishedDefinition: w.published };
    const before = await gather({ app, def: v.def, actorId: 'owner' }, w.deps);
    const { baselinesHash: _drop, ...without } = w.deps;
    assert.equal((await gather({ app, def: v.def, actorId: 'owner' }, without)).fingerprint, before.fingerprint, 'no baselines: the fingerprint an app had');
    assert.equal((await previewGoLive({ app, def: v.def, actorId: 'owner' }, w.deps)).round.verdict, 'failed');
    approved = 'hash-of-the-approved-look';
    const after = await gather({ app, def: v.def, actorId: 'owner' }, w.deps);
    assert.notEqual(after.fingerprint, before.fingerprint);
    assert.equal(after.parts.baselines, approved);
    w.roundResult = report('passed', tests);
    await publishThrough(goLiveGate, w, v.def);
    assert.equal(w.roundRuns, 2, 'the approval starts a new round instead of reusing the red report');
});

test('a public screen that lists a table visitors may not read asks for its own acknowledgement', async () => {
    const w = gateWorld();
    const v = variant((d) => {
        d.screens.find((s) => s.id === 'scr_intake').sections[0].children.push({ id: 'lst_orders', type: 'list', props: { source: { kind: 'records', tableId: 'tbl_orders' } } });
    });
    const answer = await publishThrough(goLiveGate, w, v.def);
    assert.equal(answer.body.code, 'golive.needs_ack');
    assert.deepEqual(keysOf(answer), ['public_unreadable:scr_intake:orders']);
    assert.equal((await publishThrough(goLiveGate, w, v.def, { acks: keysOf(answer) })).ok, true);
});
