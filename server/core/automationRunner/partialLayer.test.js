'use strict';

// Exercise the real history projections as well as dispatch. The batched
// loader used by "only" used to discard every call_layer input.
const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const recorder = require('../../testUtils/routeHarness').recordDb();
const runs = require('../../stores/automationStore/runs');
const { installRunnerStoreStubs } = require('../automationRunner.testkit');
const { storeStub } = installRunnerStoreStubs();
Object.assign(storeStub, runs);
const runner = require('../automationRunner');
const { validateDefinition } = require('../../automation/validate');
const notifications = require('../../stores/notificationStore');

let pg, close;
before(async () => {
    await recorder.settle();
    ({ pg, close } = require('../../testUtils/pglitePool').usePglitePool());
    await pg.exec('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, "organizationId" TEXT)');
    await require('../../stores/automationStore/core').initDB();
});
after(async () => close?.());

const opts = { triggerKind: 'manual_step', startedByUserId: 'owner' };
const manual = { triggerKind: 'manual', mode: 'live', startedByUserId: 'owner' };
const edge = (from, to) => ({ from, to });
const literal = value => ({ kind: 'literal', value });
const ref = path => ({ kind: 'ref', path });
const call = (id, layerKey, x = literal(id)) => ({ id, type: 'call_layer', layerKey, inputs: { x } });
const echo = (id, x = ref('trigger.output.x')) => ({ id, type: 'set', fields: { x } });
const send = { id: 'action', type: 'notification', title: 'Send', body: 'Test', channels: ['notification'] };
const layer = step => ({
    title: 'Enrich', trigger: { id: 'input', type: 'trigger', kind: 'layer_input', params: [{ name: 'x', type: 'string' }] },
    steps: [step, { id: 'out', type: 'layer_output', fields: { result: literal(true) } }],
    edges: [edge('input', step.id), edge(step.id, 'out')],
});

async function create(id, steps, edges, extra = {}) {
    const definition = { trigger: { id: 't', type: 'trigger', kind: 'manual' }, steps, edges, ...extra };
    assert.deepEqual(validateDefinition(definition).errors, []);
    await pg.query(
        "INSERT INTO automations (id,user_id,title,definition_json,version,is_active,is_draft,needs_first_run_confirm,trigger_type) " +
        "VALUES ($1,'owner','Scope',$2::jsonb,1,TRUE,FALSE,FALSE,'manual')",
        [id, JSON.stringify(definition)]);
    return { id, title: 'Scope', version: 1, userId: 'owner', triggerType: 'manual', definition };
}

async function output(run, id) {
    assert.equal(run.status, 'success', run.error);
    const row = (await runs.getRunSteps(run.id)).find(r => r.stepId === id);
    assert.ok(row, id);
    return row.output;
}

for (const mode of ['only', 'upTo']) {
    test(mode + ' selects the exact flowlet even when the other one sends under the same local id', async () => {
        const a = await create('two-' + mode, [call('left', 'alpha'), call('right', 'beta')], [edge('t', 'left'), edge('t', 'right')],
            { layers: { alpha: layer(send), beta: layer(echo('action')) } });
        const run = await runner.runPartial(a, 'right/action', { ...opts, mode });
        assert.deepEqual(await output(run, 'right/action'), { x: 'right' });
        await assert.rejects(() => runner.runPartial(a, 'action', opts), { code: 'step_id_ambiguous' });
        await assert.rejects(() => runner.runPartial(a, 'missing/action', opts), { code: 'step_not_found' });
        await assert.rejects(() => runner.runPartial(a, 'right/action', { ...opts, layerKey: 'alpha' }), { code: 'step_not_found' });
    });
}

for (const seeded of [false, true]) {
    test('a reused flowlet takes the mapped input of its own call site, seeded ' + seeded, async () => {
        const a = await create('shared-' + seeded, [call('a', 'shared'), call('b', 'shared')], [edge('t', 'a'), edge('t', 'b')],
            { layers: { shared: layer(echo('action')) } });
        const first = await runner.executeAutomation(a, manual);
        assert.deepEqual(await output(first, 'b/action'), { x: 'b' });
        const rows = await runs.getRunStepsForRuns([first.id]);
        assert.deepEqual(rows.find(s => s.stepId === 'b').input, { x: 'b' });
        // The current mapping no longer supplies the old value.
        a.definition.steps[1].inputs.x = literal('edited');
        const result = await runner.runPartial(a, 'b/action', { ...opts, seedRunId: seeded ? first.id : null });
        assert.deepEqual(await output(result, 'b/action'), { x: 'b' });
        await assert.rejects(() => runner.runPartial(a, 'action', opts), { code: 'step_id_ambiguous' });
    });
}

test('nested flowlet calls map from the correct parent and use their full history key', async () => {
    const a = await create('nested', [call('first', 'outer'), call('second', 'outer')], [edge('t', 'first'), edge('t', 'second')], {
        layers: { outer: layer(call('inner', 'shared', ref('trigger.output.x'))), shared: layer(echo('action')) },
    });
    const path = 'second/inner/action';
    assert.deepEqual(await output(await runner.runPartial(a, path, opts), path), { x: 'second' });
    const source = await runner.executeAutomation(a, manual);
    assert.deepEqual(await output(await runner.runPartial(a, path, { ...opts, mode: 'from', seedRunId: source.id }), path), { x: 'second' });
});

test('a detached layer uses its own pin and keeps bare history separate from its callers', async () => {
    const shared = layer(echo('action'));
    shared.trigger.pinnedOutput = { x: 'detached' };
    const a = await create('detached', [call('a', 'shared'), call('b', 'shared')], [edge('t', 'a'), edge('t', 'b')], { layers: { shared } });
    await runner.executeAutomation(a, manual);
    const run = await runner.runPartial(a, 'action', { ...opts, layerKey: 'shared' });
    assert.deepEqual(await output(run, 'action'), { x: 'detached' });
    const seedRunId = run.id;
    const again = await runner.runPartial(a, 'action', { ...opts, layerKey: 'shared', seedRunId });
    assert.deepEqual(await output(again, 'action'), { x: 'detached' });
    await assert.rejects(() => runner.runPartial(a, 'a/action', { ...opts, seedRunId }), { code: 'seed_trigger_changed' });
});

test('recent history never crosses triggers, even for an upstream id shared by both branches', async () => {
    const a = await create('recent', [echo('shared'), echo('onlyW', ref('steps.shared.output.x'))],
        [edge('t', 'shared'), edge('w', 'shared'), edge('shared', 'onlyW')], { triggers: [{ id: 'w', type: 'trigger', kind: 'webhook' }] });
    const w = await runner.executeAutomation(a, { ...manual, rootStepId: 'w', triggerPayload: { x: 'webhook' } });
    await runner.executeAutomation(a, { ...manual, triggerPayload: { x: 'manual' } });
    const run = await runner.runPartial(a, 'onlyW', { ...opts, rootStepId: 'w' });
    assert.deepEqual(await output(run, 'onlyW'), { x: 'webhook' });
    assert.equal(run.replaySource.runId, w.id);
});

test('selecting a historical run takes its entry and payload through a reordered multi-trigger graph', async () => {
    const step = { ...echo('shared'), fields: { root: ref('trigger.id'), x: ref('trigger.output.x') } };
    const a = await create('chosen', [step], [edge('t', 'shared'), edge('w', 'shared')], { triggers: [{ id: 'w', type: 'trigger', kind: 'webhook' }] });
    const source = await runner.executeAutomation(a, { ...manual, rootStepId: 'w', triggerPayload: { x: 'webhook' } });
    const retry = { ...opts, mode: 'from', seedRunId: source.id, triggerPayload: { x: 'wrong' } };
    const check = async () => {
        const replay = await runner.runPartial(a, 'shared', retry);
        assert.deepEqual(await output(replay, 'shared'), { root: 'w', x: 'webhook' });
    };
    await check();
    const d = a.definition;
    [d.trigger, d.triggers[0]] = [d.triggers[0], d.trigger];
    await check();
    d.edges = [edge('t', 'shared')];
    await assert.rejects(() => runner.runPartial(a, 'shared', retry), { code: 'seed_trigger_changed' });
    d.trigger = d.triggers.pop();
    await assert.rejects(() => runner.runPartial(a, 'shared', retry), { code: 'seed_trigger_changed' });
});

for (const path of ['t', 'input']) {
    test('a retry from ' + path + ' requires a current plan before sending from inside a flowlet', async () => {
        const a = await create('plan-' + path, [call('b', 'beta')], [edge('t', 'b')], { layers: { beta: layer(send) } });
        const sent = [];
        notifications.createNotification = async ({ title }) => { if (title === 'Send') sent.push(title); };
        const first = await runner.runPartial(a, path, { ...opts, mode: 'only', triggerPayload: { x: 'sample' } });
        const retry = { ...opts, mode: 'from', seedRunId: first.id };
        const plan = await runner.planPartialRun(a, path, retry);
        assert.equal(plan.requiresConfirm, true);
        assert.deepEqual(plan.sideEffects.map(s => s.stepId), [path === 't' ? 'b/action' : 'action']);
        await assert.rejects(() => runner.runPartial(a, path, retry), { code: 'side_effects_need_confirm' });
        assert.deepEqual(sent, []);
        const confirmed = await runner.runPartial(a, path, { ...retry, confirmSideEffects: true, planToken: plan.planToken });
        assert.equal(confirmed.status, 'success');
        assert.deepEqual(sent, ['Send']);
    });
}

test('a loop-body test uses the sample and metadata of its own secondary root, including on the next click', async () => {
    const body = [echo('item', ref('loop.item')), echo('copy', ref('steps.item.output.x'))];
    const loop = { id: 'loop', type: 'loop', maxIterations: 10, overRef: 'trigger.output.items', itemVar: 'item', body };
    const a = await create('loop', [echo('primary'), loop], [edge('t', 'primary'), edge('w', 'loop')], {
        trigger: { id: 't', type: 'trigger', kind: 'manual', pinnedOutput: { items: ['wrong'] } },
        triggers: [{ id: 'w', type: 'trigger', kind: 'webhook', pinnedOutput: { items: ['right'] } }],
    });
    const first = await runner.runPartial(a, 'loop/item', { ...opts, triggerPayload: { items: ['wrong'] } });
    assert.equal(first.rootStepId, 'w');
    assert.deepEqual(await output(first, 'loop/item'), { x: 'right' });
    const next = await runner.runPartial(a, 'loop/copy', { ...opts, seedRunId: first.id });
    assert.deepEqual(await output(next, 'loop/copy'), { x: 'right' });
    assert.deepEqual((await runs.getRunSteps(next.id)).map(row => row.stepId), ['loop/copy']);
});

test('a remote stop prevents even the opening write for the next step', async () => {
    const a = await create('remote-stop', [echo('a')], [edge('t', 'a')]);
    const run = await runner.executeAutomation(a, { ...manual, triggerPayload: { x: 1 } });
    await pg.query('UPDATE automation_runs SET cancel_requested = TRUE WHERE id = $1', [run.id]);
    const opened = await runs.recordRunStep({ runId: run.id, stepId: 'b', stepType: 'set', status: 'running' });
    assert.equal(opened, false);
    assert.deepEqual((await runs.getRunSteps(run.id)).map(row => row.stepId), ['a']);
});
