/**
 * RM-9: a partial run WITHOUT a chosen run is planned too. A prerequisite of the
 * target that no recent live run has an output for is executed live to feed the
 * target (runDag fillMissingUpstream); when that prerequisite sends or writes,
 * the run is refused with 409 side_effects_need_confirm until the caller
 * confirms. A dry run leaves no replay data, so before this ▶ Execute after a dry
 * run mailed for real on every click. Live targets and descendants need the
 * same confirmation. A replayed or pinned prerequisite runs nothing.
 *
 * Run: cd server && node --test core/automationRunner/partialRunPlan.confirm.test.js
 */

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');
require('../../automation/runnerPorts');
require('../../integrations/runnerPorts');
require('../../services/runnerPorts');
const { installPartialRunHarness } = require('../automationRunner.partial.testkit');

const { runner, runStepsByRun, makeRun, reset } = installPartialRunHarness();
const { configurePartialRuns } = require('./partialRuns');
const { executePartial } = require('./partialRunPlan');

const executed = [];
let restore = () => {};
beforeEach(() => {
    reset();
    executed.length = 0;
    restore = configurePartialRuns({ executeAutomation: async (a, opts) => { executed.push(opts); return { id: 'run-x', status: 'success' }; } });
});
after(() => { restore(); setImmediate(() => process.exit(process.exitCode || 0)); });

/** trigger → N (notification: sends) → T (set, the target) → W (notification after it). */
function automation({ pinN = false } = {}) {
    return {
        id: 'auto-1', version: 1, userId: 'user-1', organizationId: null, title: 'Upstream send', triggerType: 'manual',
        definition: {
            trigger: { id: 'trig', type: 'trigger', kind: 'manual' },
            steps: [
                { id: 'N', type: 'notification', title: 'Heads up', message: 'Sent', ...(pinN ? { pinnedOutput: { sent: true } } : {}) },
                { id: 'T', type: 'set', fields: { ok: { kind: 'literal', value: true } } },
                { id: 'W', type: 'notification', title: 'Done', message: 'Done' },
            ],
            edges: [{ from: 'trig', to: 'N' }, { from: 'N', to: 'T' }, { from: 'T', to: 'W' }],
        },
    };
}

async function rejects409(promise, steps = ['N'], missing = ['N']) {
    let details;
    await assert.rejects(promise, (e) => {
        assert.strictEqual(e.status, 409);
        assert.strictEqual(e.code, 'side_effects_need_confirm');
        assert.deepStrictEqual(e.details.steps.map((s) => s.stepId), steps);
        assert.deepStrictEqual(e.details.missingUpstream, missing);
        assert.ok(e.details.planToken);
        details = e.details;
        return true;
    });
    return details;
}

test('a sending prerequisite with no replayed output needs a confirm; nothing runs before it', async () => {
    await rejects409(runner.runPartial(automation(), 'T', { mode: 'only', triggerKind: 'manual_step' }));
    await rejects409(runner.runPartial(automation(), 'T', { mode: 'from', triggerKind: 'manual_step' }), ['N', 'W']);
    assert.strictEqual(executed.length, 0);
});

test('the flag alone is insufficient and a matching plan executes exactly once', async () => {
    const options = { mode: 'only', triggerKind: 'manual_step', confirmSideEffects: true };
    const plan = await rejects409(runner.runPartial(automation(), 'T', options));
    const run = await runner.runPartial(automation(), 'T', { ...options, planToken: plan.planToken });
    assert.strictEqual(run.status, 'success');
    assert.strictEqual(executed.length, 1);
    assert.strictEqual(executed[0].onlyStepId, 'T');
    // Without a chosen run the response carries no rerun plan (that stays the seeded re-run's).
    assert.strictEqual(run.rerunPlan, undefined);
});

test('a prerequisite a recent live run has an output for is replayed: no confirm', async () => {
    const prior = makeRun({ automationId: 'auto-1', version: 1, userId: 'user-1', triggerKind: 'manual', triggerPayload: null, mode: 'live' });
    runStepsByRun.get(prior.id).push({ runId: prior.id, stepId: 'N', parentStepId: null, stepType: 'notification', attempts: 1, status: 'success', output: { sent: true } });
    await runner.runPartial(automation(), 'T', { mode: 'only', triggerKind: 'manual_step' });
    assert.strictEqual(executed.length, 1);
});

test('a dry run leaves no replay data, so it does not lift the confirm', async () => {
    const dry = makeRun({ automationId: 'auto-1', version: 1, userId: 'user-1', triggerKind: 'dry_run', triggerPayload: null, mode: 'dry_run' });
    runStepsByRun.get(dry.id).push({ runId: dry.id, stepId: 'N', parentStepId: null, stepType: 'notification', attempts: 1, status: 'success', output: { _dryRun: true } });
    await rejects409(runner.runPartial(automation(), 'T', { mode: 'only', triggerKind: 'manual_step' }));
});

test('a pinned prerequisite runs nothing: no confirm', async () => {
    await runner.runPartial(automation({ pinN: true }), 'T', { mode: 'only', triggerKind: 'manual_step' });
    assert.strictEqual(executed.length, 1);
});

test('a sending target itself needs confirmation', async () => {
    await rejects409(runner.runPartial(automation(), 'N', { mode: 'only' }), ['N'], []);
    assert.strictEqual(executed.length, 0);
});

test('upTo names the real prerequisites, guards them, then stops at the requested step', async () => {
    const opts = { mode: 'upTo', triggerKind: 'manual_step' };
    const plan = await rejects409(runner.runPartial(automation(), 'T', opts));
    assert.deepStrictEqual(plan.willExecute, ['N', 'T']);
    assert.strictEqual(executed.length, 0);
    await runner.runPartial(automation(), 'T', { ...opts, confirmSideEffects: true, planToken: plan.planToken });
    assert.strictEqual(executed[0].untilStepId, 'T');
});

test('a changed mode, draft or trigger sample needs a new review, even with the same list of effects', async () => {
    const a = automation();
    const opts = { mode: 'only', triggerPayload: { recipient: 'sample-1' }, startedByUserId: 'owner' };
    const { planToken } = await rejects409(runner.runPartial(a, 'T', opts));
    const confirmed = { ...opts, confirmSideEffects: true, planToken };
    for (const change of [{ mode: 'upTo' }, { triggerPayload: { recipient: 'sample-2' } }, { startedByUserId: 'tester' }]) {
        const updated = await rejects409(runner.runPartial(a, 'T', { ...confirmed, ...change }));
        assert.notStrictEqual(updated.planToken, planToken);
    }
    a.definition.steps[0].message = 'Edited';
    const updated = await rejects409(runner.runPartial(a, 'T', confirmed));
    assert.notStrictEqual(updated.planToken, planToken);
    assert.strictEqual(executed.length, 0);
});

test('from names even a downstream send when the prerequisite is pinned', async () => {
    const a = automation({ pinN: true });
    const details = await rejects409(runner.runPartial(a, 'T', { mode: 'from' }), ['W'], []);
    assert.deepStrictEqual(details.simulated, ['N']);
    a.definition.steps[2].disabled = true;
    const plan = await runner.planPartialRun(a, 'T', { mode: 'from' });
    assert.deepStrictEqual(plan.simulated, ['N', 'W']);
    assert.deepStrictEqual(plan.sideEffects, []);
    assert.strictEqual(plan.requiresConfirm, false);
    await runner.runPartial(a, 'T', { mode: 'from' });
    assert.strictEqual(executed.length, 1);
});

test('the plan names the actual action inside a container and excludes disabled actions', async () => {
    const a = automation();
    const [send] = a.definition.steps;
    a.definition.steps[0] = { id: 'N', type: 'loop', body: [send, { ...send, id: 'ignored', disabled: true }] };
    const plan = await rejects409(runner.runPartial(a, 'T', { mode: 'upTo' }), ['N/N']);
    assert.deepStrictEqual(plan.simulated, ['N/ignored']);
});

test('an absent plan blocks live dispatch', async () => {
    await assert.rejects(() => executePartial(() => assert.fail('must not dispatch'), automation(), {}, { seed: {} }),
        { code: 'partial_plan_missing' });
});
