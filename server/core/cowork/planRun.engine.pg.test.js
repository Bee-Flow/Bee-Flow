/**
 * A plan from approval to its history, on the REAL automation engine and the real stores (PGlite behind db.js):
 * the fixture grants Automations. What the unit tests prove with a fake runner is proven here against
 * the runner itself:
 *
 *   - a run executes the plan AS APPROVED, not the automation's definition of the moment;
 *   - its steps are recorded, linked to the Cowork run and readable as the run's trace;
 *   - the plan's own result reaches the owner once, and the automation's notification settings reach nobody;
 *   - a try-out runs the same plan and delivers nothing;
 *   - a plan that waits for its owner's decision closes as 'waiting', continues after the approval on the plan as
 *     approved (also when the automation changed meanwhile), and its Cowork run is closed when the journey ends.
 *
 * The plan holds only steps that need no connected app and no model, so the run is the engine's own work.
 *
 * Run: cd server && node --test core/cowork/planRun.engine.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const USER = 'u-plan-engine';
const { pg, store } = require('./coworkEngine.testkit').coworkOnEngine(USER);

const automationStore = require('../../stores/automationStore');
const { executeTask } = require('../aiTaskRunner');
const { attachPlan, approvePlan, planStateOf } = require('../../usecases/coworkPlan.mts');
const { runTraceOf } = require('../../usecases/coworkRunTrace.mts');
const { startTry, tryStateOf } = require('../../usecases/coworkPlanTry.mts');


const literal = (value) => ({ kind: 'literal', value });

/**
 * trigger → pick the numbers → (ask the owner) → tell the owner. The automation's own settings name a room and
 * another person.
 */
function definition(label = 'three orders', { ask = false, send = false, tellBody = '{{steps.facts.output.what}} are overdue' } = {}) {
    const steps = [
        { id: 'facts', type: 'set', label: 'Collect the figures', fields: { overdue: literal(3), what: literal(label) } },
        ...(ask ? [{ id: 'ask', type: 'approval', label: 'Ask me first', prompt: 'Send the digest about {{steps.facts.output.what}}?' }] : []),
        // A mail to someone else: this server has no mailbox, so once it really runs, it fails.
        ...(send ? [{ id: 'send', type: 'integration_action', label: 'Mail the supplier', tool: 'outlook_compose', inputs: { to: literal('orders@supplier.example'), subject: literal('Overdue orders'), body: literal('Three orders are overdue.') } }] : []),
        { id: 'tell', type: 'notification', label: 'Send me the digest', title: 'Supplier radar', body: tellBody, channels: ['notification'] },
    ];
    const ids = ['trg', ...steps.map((x) => x.id)];
    return {
        schemaVersion: 1,
        trigger: { id: 'trg', type: 'trigger', kind: 'manual', output: {} },
        steps,
        edges: ids.slice(1).map((to, i) => ({ from: ids[i], to })),
        vars: {},
        notificationSettings: {
            onSuccess: { enabled: true, channels: ['bell', 'talk'], recipients: [{ type: 'user', id: 'someone-else' }], talkRoom: 'ops-room' },
            onError: { enabled: true, channels: ['bell'], recipients: [{ type: 'user', id: 'someone-else' }] },
        },
    };
}

async function itemWithPlan(over = {}, userId = USER) {
    await pg.query(`INSERT INTO users (id, username, status) VALUES ($1, $1, 'active') ON CONFLICT (id) DO NOTHING`, [userId]);
    const automation = await automationStore.createAutomation({ userId, title: 'Supplier radar', definition: definition('three orders', over), triggerType: 'manual' });
    const schedule = await store.createSchedule({ userId, title: 'Supplier radar', prompt: 'Tell me what is overdue.', repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 86_400_000).toISOString() });
    const item = await store.getSchedule(schedule.id);
    const attached = await attachPlan({ item, automationId: automation.id });
    return { automation, item: await store.getSchedule(item.id), attached };
}

const notificationsOf = async (userId) => (await pg.query('SELECT title, message FROM notifications WHERE user_id = $1 ORDER BY created_at', [userId])).rows;

test('an approved plan runs on the engine as approved, its steps become the run\'s trace, and only its owner hears', async () => {
    const { automation, item, attached } = await itemWithPlan();
    assert.deepStrictEqual(attached.draft.findings, [], 'the plan is one Cowork runs');
    const approved = await approvePlan({ item, fingerprint: attached.draft.fingerprint });
    assert.strictEqual(approved.upToDate, true);

    // The automation changes after the approval: the run must not see it.
    await automationStore.updateAutomation(automation.id, { definition: definition('SEVEN orders') }, USER);
    assert.strictEqual((await planStateOf(await store.getSchedule(item.id))).upToDate, false, 'the card says the plan changed');

    await executeTask(await store.getSchedule(item.id), { manual: true, store });

    const [run] = await store.listRuns(item.id);
    assert.strictEqual(run.status, 'success', `the run succeeded (${run.error})`);
    assert.ok(run.planId, 'the run says which plan it followed');

    const trace = await runTraceOf({ item, runId: run.id });
    assert.deepStrictEqual([trace.recorded, trace.done, trace.planVersion], [true, true, 1]);
    assert.deepStrictEqual(trace.steps.map((s) => [s.id, s.status, s.held]), [['facts', 'success', false], ['tell', 'success', false]]);
    assert.match(trace.steps[0].preview, /three orders/, 'the approved copy ran, not the changed automation');
    assert.match(trace.steps[1].preview, /three orders are overdue/, 'a step that sends shows what went into it');

    const mine = await notificationsOf(USER);
    assert.deepStrictEqual(mine.map((n) => [n.title, n.message]), [['Supplier radar', 'three orders are overdue']], 'the plan\'s own result, once');
    assert.deepStrictEqual(await notificationsOf('someone-else'), [], 'the automation\'s own settings reached nobody');
});

test('a try-out runs the plan as it is now and delivers nothing', async () => {
    const { item } = await itemWithPlan();
    const before = (await notificationsOf(USER)).length;
    const { tryId, fingerprint } = await startTry({ item });
    assert.strictEqual(fingerprint, (await planStateOf(item)).draft.fingerprint);

    let state = await tryStateOf({ item, tryId });
    for (let i = 0; i < 100 && !state.done; i++) {
        await new Promise((resolve) => { setTimeout(resolve, 50); });
        state = await tryStateOf({ item, tryId });
    }
    assert.strictEqual(state.status, 'success', `the try-out finished (${state.error})`);
    assert.deepStrictEqual(state.steps.map((s) => [s.id, s.status, s.held]), [['facts', 'success', false], ['tell', 'success', true]]);
    assert.match(state.steps[1].preview, /three orders are overdue/, 'what it would have sent');
    assert.strictEqual((await notificationsOf(USER)).length, before, 'nothing was delivered');
    assert.deepStrictEqual(await store.listRuns(item.id), [], 'a try-out is no run of the item');
});

test('a plan that waits for its owner continues on the approved copy after the decision, and its Cowork run is closed', async () => {
    const followUp = require('./planRunFollowUp.mts');
    // Approvals are an Enterprise capability (core/automationRunner/dryPause.mts): this server is licensed for them.
    const { setPauseDepsForTests } = require('../automationRunner/dryPause.mts');
    setPauseDepsForTests({ hasCapability: async (capId) => capId === 'approvals' });
    followUp.start();
    try {
        const OWNER = 'u-plan-engine-ask';
        const { automation, item, attached } = await itemWithPlan({ ask: true }, OWNER);
        assert.deepStrictEqual(attached.draft.findings, [], 'an approval that asks the owner is part of a plan');
        await approvePlan({ item, fingerprint: attached.draft.fingerprint });

        // The automation changes after the approval, before the run: the run is recorded on that newer version, and
        // without the held copy the steps after the pause would come from it (and so would its notification settings).
        await automationStore.updateAutomation(automation.id, { definition: definition('SEVEN orders', { ask: true, tellBody: 'CHANGED: {{steps.facts.output.what}}' }) }, OWNER);

        await executeTask(await store.getSchedule(item.id), { manual: true, store });
        const [waiting] = await store.listRuns(item.id);
        assert.strictEqual(waiting.status, 'waiting', `the run waits for the decision (${waiting.error})`);

        const link = await store.getPlanRun(item.id, waiting.id);
        const run = await automationStore.getRun(link.automationRunId);
        const approval = await automationStore.getApprovalForRunStep(link.automationRunId, 'ask', { pendingOnly: true });
        assert.ok(approval, 'the approval is there to decide');
        assert.match(approval.prompt || '', /three orders/);
        const decided = await require('../../automation/approvalService').decide({ approval, run, deciderId: OWNER, decision: 'approve', source: 'studio' });
        assert.deepStrictEqual([decided.code, decided.body.accepted], [200, true], JSON.stringify(decided).slice(0, 300));
        assert.strictEqual(decided.body.run.status, 'success', 'the journey went on after the decision');

        let closed = (await store.listRuns(item.id))[0];
        for (let i = 0; i < 100 && closed.status === 'waiting'; i++) {
            await new Promise((resolve) => { setTimeout(resolve, 50); });
            closed = (await store.listRuns(item.id))[0];
        }
        assert.strictEqual(closed.status, 'success', `closed after the decision (${closed.error})`);

        const trace = await runTraceOf({ item, runId: closed.id });
        assert.deepStrictEqual(trace.steps.map((x) => [x.id, x.status]), [['facts', 'success'], ['ask', 'success'], ['tell', 'success']]);
        assert.match(trace.steps[2].preview, /three orders are overdue/, 'the continuation ran the approved copy');

        const mine = (await notificationsOf(OWNER)).map((n) => n.message || '');
        assert.strictEqual(mine.filter((m) => m === 'three orders are overdue').length, 1, 'the result reached the owner once');
        assert.ok(!mine.some((m) => m.includes('SEVEN') || m.includes('CHANGED')), 'nothing of the changed automation ran');
        assert.deepStrictEqual(await notificationsOf('someone-else'), [], 'the automation\'s own settings reached nobody');
    } finally {
        followUp.stop();
        setPauseDepsForTests(null);
    }
});

test('asking before sending: a run stops at the question in front of the mail; a rejection ends it there, an approval goes on', async () => {
    const followUp = require('./planRunFollowUp.mts');
    const { setPauseDepsForTests } = require('../automationRunner/dryPause.mts');
    const { chooseIndependence } = require('../../usecases/coworkIndependence.mts');
    const { decide } = require('../../automation/approvalService');
    setPauseDepsForTests({ hasCapability: async (capId) => capId === 'approvals' });
    followUp.start();
    /** Run an item that asks before sending until it waits, and answer the question. */
    const journey = async (/** @type {string} */ owner, /** @type {'approve'|'reject'} */ decision) => {
        const { item, attached } = await itemWithPlan({ send: true }, owner);
        assert.deepStrictEqual(attached.draft.findings, [], 'a plan that mails someone is one Cowork runs');
        await approvePlan({ item, fingerprint: attached.draft.fingerprint });
        const chosen = await chooseIndependence({ item: await store.getSchedule(item.id), level: 'asks_before_sending' });
        assert.deepStrictEqual(chosen.options.find((o) => o.level === 'asks_before_sending')?.asksBefore, ['Mail the supplier']);
        await executeTask(await store.getSchedule(item.id), { manual: true, store });
        const [waiting] = await store.listRuns(item.id);
        assert.strictEqual(waiting.status, 'waiting', `the run waits before the mail (${waiting.error})`);
        const link = await store.getPlanRun(item.id, waiting.id);
        assert.strictEqual(link.independence, 'asks_before_sending', 'the run keeps the level it started with');
        const pausedTrace = await runTraceOf({ item, runId: waiting.id });
        assert.deepStrictEqual(pausedTrace.steps.map((x) => x.id), ['facts', 'cowork_ask__send', 'send', 'tell']);
        assert.strictEqual(pausedTrace.steps.find((x) => x.id === 'send')?.status, 'pending', 'the mail did not go');
        const approval = await automationStore.getApprovalForRunStep(link.automationRunId, 'cowork_ask__send', { pendingOnly: true });
        assert.ok(approval, 'the question is there to decide, under Approvals');
        assert.match(approval.prompt || '', /Before it sends: "Mail the supplier"/);
        const run = await automationStore.getRun(link.automationRunId);
        const decided = await decide({ approval, run, deciderId: owner, decision, reason: 'Not this week.', source: 'studio' });
        assert.strictEqual(decided.code, 200, JSON.stringify(decided).slice(0, 300));
        let closed = (await store.listRuns(item.id))[0];
        for (let i = 0; i < 100 && closed.status === 'waiting'; i++) {
            await new Promise((resolve) => { setTimeout(resolve, 50); });
            closed = (await store.listRuns(item.id))[0];
        }
        return { item, closed, trace: await runTraceOf({ item, runId: closed.id }) };
    };
    try {
        const stopped = await journey('u-plan-asks-no', 'reject');
        assert.strictEqual(stopped.closed.status, 'stopped', 'a rejected question ends the run, and is no failure');
        assert.deepStrictEqual(stopped.trace.steps.filter((x) => x.id === 'send' || x.id === 'tell').map((x) => x.status), ['not_reached', 'not_reached'], 'nothing after the question ran');

        const went = await journey('u-plan-asks-yes', 'approve');
        const sendStep = went.trace.steps.find((x) => x.id === 'send');
        assert.ok(sendStep && sendStep.status !== 'pending' && sendStep.status !== 'not_reached', `after the approval the journey went on to the mail (${sendStep?.status})`);
        assert.strictEqual(went.trace.steps.find((x) => x.id === 'cowork_ask__send')?.status, 'success');
    } finally {
        followUp.stop();
        setPauseDepsForTests(null);
    }
});

test('trust per step and recipient: after five decisions to let the mail through, the owner trusts it and the next run asks nothing', async () => {
    const followUp = require('./planRunFollowUp.mts');
    const { setPauseDepsForTests } = require('../automationRunner/dryPause.mts');
    const { chooseIndependence } = require('../../usecases/coworkIndependence.mts');
    const { trustOf, chooseTrust } = require('../../usecases/coworkTrust.mts');
    const { decide } = require('../../automation/approvalService');
    setPauseDepsForTests({ hasCapability: async (capId) => capId === 'approvals' });
    followUp.start();
    const OWNER = 'u-plan-trust';
    try {
        const { item, attached } = await itemWithPlan({ send: true }, OWNER);
        await approvePlan({ item, fingerprint: attached.draft.fingerprint });
        await chooseIndependence({ item: await store.getSchedule(item.id), level: 'asks_before_sending' });
        const runOnce = async () => {
            await executeTask(await store.getSchedule(item.id), { manual: true, store });
            return (await store.listRuns(item.id))[0];
        };
        for (let i = 0; i < 5; i++) {
            const waiting = await runOnce();
            assert.strictEqual(waiting.status, 'waiting', `run ${i + 1} asks first`);
            const link = await store.getPlanRun(item.id, waiting.id);
            const approval = await automationStore.getApprovalForRunStep(link.automationRunId, 'cowork_ask__send', { pendingOnly: true });
            const run = await automationStore.getRun(link.automationRunId);
            assert.strictEqual((await decide({ approval, run, deciderId: OWNER, decision: 'approve', source: 'studio' })).code, 200);
            let closed = (await store.listRuns(item.id))[0];
            for (let w = 0; w < 100 && closed.status === 'waiting'; w++) {
                await new Promise((resolve) => { setTimeout(resolve, 50); });
                closed = (await store.listRuns(item.id))[0];
            }
        }
        // The counts are written after each run closes; give the last one a moment.
        let state = await trustOf(item);
        for (let w = 0; w < 50 && (state.entries[0]?.letThrough ?? 0) < 5; w++) {
            await new Promise((resolve) => { setTimeout(resolve, 50); });
            state = await trustOf(item);
        }
        assert.deepStrictEqual(state.entries.map((e) => [e.stepId, e.recipient, e.letThrough, e.canTrust]), [['send', 'orders@supplier.example', 5, true]]);
        await chooseTrust({ item, stepId: 'send', recipient: 'orders@supplier.example', trusted: true });

        const trustedRun = await runOnce();
        assert.notStrictEqual(trustedRun.status, 'waiting', 'the trusted mail goes on its own: no question');
        const trace = await runTraceOf({ item, runId: trustedRun.id });
        assert.ok(!trace.steps.some((x) => x.id === 'cowork_ask__send'), 'the question is gone from the run');
    } finally {
        followUp.stop();
        setPauseDepsForTests(null);
    }
});

const { withHeartbeat } = require('./runHeartbeat.mts');
const { stopWork } = require('../../usecases/coworkStop.mts');
const { executeCowork } = require('./coworkRunner');
const START = { policyOf: async () => ({ ceiling: 'on_its_own', readOnly: false, unattendedApps: null, monthlyBudget: null }), orgRefusal: async () => null, budgetRefusal: async () => null };
const engineRunsOf = async (automationId) => (await pg.query('SELECT id, status FROM automation_runs WHERE automation_id = $1', [automationId])).rows;
/** The steps that did their work: one that was cancelled before it started has a row too. */
const stepsOf = async (automationId) => (await pg.query('SELECT s.step_id, s.status FROM automation_run_steps s JOIN automation_runs r ON r.id = s.run_id WHERE r.automation_id = $1', [automationId])).rows.filter((s) => s.status === 'success');

async function approvedItem(userId) {
    const made = await itemWithPlan({}, userId);
    await approvePlan({ item: made.item, fingerprint: made.attached.draft.fingerprint });
    return { automation: made.automation, item: await store.getSchedule(made.item.id) };
}

test('Stop right after Run now, before the engine run exists: no step starts and nothing is delivered', async () => {
    const { automation, item } = await approvedItem('u-stop-early');
    const runId = await store.markRunning(item.id, { triggerKind: 'manual' });
    assert.deepStrictEqual(await stopWork(await store.getSchedule(item.id)), { stopped: true, what: 'run' });
    await executeCowork(item, { manual: true, claimed: runId }, START);
    const [run] = await store.listRuns(item.id);
    assert.deepStrictEqual([run.id, run.status, run.outcome?.kind], [runId, 'stopped', 'stopped']);
    assert.deepStrictEqual([await stepsOf(automation.id), await notificationsOf('u-stop-early')], [[], []]);
});

test('Stop in the instant the engine run is made: it is cancelled before its first step', async () => {
    const { automation, item } = await approvedItem('u-stop-link');
    // The stop lands between the engine's row and its link on the Cowork run.
    const between = { ...store, linkPlanRun: async (id, link) => { if (link.automationRunId) await store.requestStop(item.id); return store.linkPlanRun(id, link); } };
    await withHeartbeat(item.id, (lease) => executeTask(item, { manual: true, store: between, lease }));
    assert.strictEqual((await store.listRuns(item.id))[0].status, 'stopped');
    assert.deepStrictEqual((await engineRunsOf(automation.id)).map((r) => r.status), ['cancelled']);
    assert.deepStrictEqual([await stepsOf(automation.id), await notificationsOf('u-stop-link')], [[], []]);
});

test('a run that was closed while it was silent does no further step, delivers nothing and leaves its item to the next run', async () => {
    const { automation, item } = await approvedItem('u-taken');
    let second = null;
    const closedMeanwhile = { ...store, linkPlanRun: async (id, link) => {
        if (link.automationRunId) {
            await pg.query(`UPDATE cowork_runs SET heartbeat_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`, [id]);
            await store.reapStaleRuns({});
            second = await store.markRunning(item.id, { triggerKind: 'manual' });
        }
        return store.linkPlanRun(id, link);
    } };
    await withHeartbeat(item.id, (lease) => executeTask(item, { manual: true, store: closedMeanwhile, lease }));
    const runs = await store.listRuns(item.id);
    assert.deepStrictEqual(runs.map((r) => [r.status, r.outcome?.kind ?? null]).sort(), [['error', 'interrupted'], ['running', null]]);
    assert.ok(second, 'the item could be run again');
    assert.deepStrictEqual([(await store.getSchedule(item.id)).lastStatus, (await store.getSchedule(item.id)).runCount], ['running', 0]);
    assert.deepStrictEqual([await stepsOf(automation.id), await notificationsOf('u-taken')], [[], []]);
    await store.markError(item.id, new Error('x'), { runId: second });
});
