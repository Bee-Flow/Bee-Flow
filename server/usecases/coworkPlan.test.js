/**
 * The plan of a Cowork item from the routes' side (./coworkPlan.mts): looking at it, naming its automation, approving
 * it and taking it off. The store, the automation lookup and the owner gate are handed in, so nothing is mocked.
 *
 * Run: cd server && node --test usecases/coworkPlan.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { planStateOf, attachPlan, approvePlan, removePlan, triedOf } = require('./coworkPlan.mts');
const { planFingerprint, permissionsOf } = require('../core/cowork/plan/planPermissions.mts');
const { fakeLookups, planOf, supplierRadar, literal } = require('../core/cowork/plan/plan.testkit');

const lookups = fakeLookups();
const ITEM = { id: 's1', userId: 'u1', triggerKind: 'schedule', planAutomationId: 'auto-1', planId: null };

/** A world with the automations given by id, and an in-memory plan store. */
function world({ automations = { 'auto-1': { id: 'auto-1', userId: 'u1', organizationId: 'org-1', kind: 'automation', definition: supplierRadar() } }, refusal = null, mayAsk = true } = {}) {
    const state = { approved: /** @type {any} */ (null), attached: /** @type {string | null} */ (null), detached: 0, approvals: /** @type {any[]} */ ([]) };
    const deps = {
        store: {
            attachPlanAutomation: async (scheduleId, automationId) => { state.attached = automationId; },
            detachPlan: async () => { state.detached += 1; state.approved = null; },
            approvePlan: async (input) => {
                state.approvals.push(input);
                state.approved = { id: `plan-${state.approvals.length}`, version: state.approvals.length, fingerprint: input.fingerprint, approvedAt: '2026-11-23T09:14:00.000Z', permissions: input.permissions, definition: input.definition };
                return state.approved;
            },
            getApprovedPlan: async () => state.approved,
        },
        getAutomation: async (id) => automations[id] ?? null,
        isManaged: async (a) => a.projectId === 'stage-project',
        mayAsk: async () => mayAsk,
        ownerRefusal: async () => refusal,
        lookups,
    };
    return { deps, state };
}

const httpError = (status, code) => (err) => err.status === status && err.code === code;

test('an item without a plan shows nothing to approve', async () => {
    const { deps } = world();
    assert.deepStrictEqual(await planStateOf({ ...ITEM, planAutomationId: null }, deps), { automationId: null, draft: null, approved: null, widens: [], upToDate: false, stepChanges: [], tried: null, wiringFixable: false, stale: false, job: null });
});

test('looking at a plan shows its steps, what it may do, no findings, and that it was never approved', async () => {
    const { deps } = world();
    const state = await planStateOf(ITEM, deps);
    assert.strictEqual(state.automationId, 'auto-1');
    assert.strictEqual(state.draft?.view.steps.length, 7);
    assert.deepStrictEqual(state.draft?.view.makeUp, { fixed: 4, ai: 2, ask: 0, deliver: 1 });
    assert.deepStrictEqual(state.draft?.permissions, permissionsOf(supplierRadar(), lookups));
    assert.deepStrictEqual(state.draft?.findings, []);
    assert.strictEqual(state.draft?.fingerprint, planFingerprint(supplierRadar()));
    assert.strictEqual(state.approved, null);
    assert.deepStrictEqual(state.widens, ['This plan has not been approved yet.']);
    assert.strictEqual(state.upToDate, false);
});

test('an automation that is gone, or someone else\'s now, shows no draft: its steps are not this owner\'s to read', async () => {
    for (const automations of [{}, { 'auto-1': { id: 'auto-1', userId: 'someone-else', definition: supplierRadar() } }]) {
        const { deps } = world({ automations });
        const state = await planStateOf(ITEM, deps);
        assert.deepStrictEqual([state.automationId, state.draft, state.upToDate], ['auto-1', null, false]);
    }
});

test('naming an automation needs one the caller owns; a missing one and someone else\'s answer alike', async () => {
    const { deps, state } = world({ automations: { mine: { id: 'mine', userId: 'u1', kind: 'automation', definition: supplierRadar() }, theirs: { id: 'theirs', userId: 'u2', kind: 'automation', definition: supplierRadar() } } });
    const item = { ...ITEM, planAutomationId: null };
    await assert.rejects(attachPlan({ item, automationId: 'theirs' }, deps), httpError(404, 'cowork_plan_refused'));
    await assert.rejects(attachPlan({ item, automationId: 'nothing' }, deps), httpError(404, 'cowork_plan_refused'));
    assert.strictEqual(state.attached, null);
    const after = await attachPlan({ item, automationId: 'mine' }, deps);
    assert.strictEqual(state.attached, 'mine');
    assert.strictEqual(after.automationId, 'mine');
    assert.strictEqual(after.approved, null, 'naming it approves nothing');
});

test('an automation a Solution stage manages is no plan: it cannot be named, and one that became managed reads as gone', async () => {
    const managed = { id: 'auto-1', userId: 'u1', kind: 'automation', projectId: 'stage-project', definition: supplierRadar() };
    const { deps } = world({ automations: { 'auto-1': managed } });
    await assert.rejects(attachPlan({ item: ITEM, automationId: 'auto-1' }, deps), httpError(404, 'cowork_plan_refused'));
    const state = await planStateOf({ ...ITEM, planAutomationId: 'auto-1' }, deps);
    assert.deepStrictEqual([state.automationId, state.draft], ['auto-1', null]);
    await assert.rejects(approvePlan({ item: { ...ITEM, planAutomationId: 'auto-1' }, fingerprint: 'f'.repeat(64) }, deps), httpError(409, 'cowork_plan_refused'));
});

test('a step that waits for a decision needs approvals in the licence: without it the card says so and nothing is approved', async () => {
    const withAsk = planOf([{ id: 'facts', type: 'set', fields: {} }, { id: 'ask', type: 'approval', prompt: 'Send it?' }, { id: 'tell', type: 'notification', title: 'Done' }]);
    const automations = { 'auto-1': { id: 'auto-1', userId: 'u1', organizationId: 'org-1', kind: 'automation', definition: withAsk } };
    const unlicensed = world({ automations, mayAsk: false });
    const state = await planStateOf(ITEM, unlicensed.deps);
    assert.deepStrictEqual(state.draft.findings.map((f) => [f.code, f.stepId]), [['ask.not_licensed', 'ask']]);
    assert.match(state.draft.findings[0].message, /needs approvals/);
    await assert.rejects(approvePlan({ item: ITEM, fingerprint: state.draft.fingerprint }, unlicensed.deps), httpError(422, 'cowork_plan_not_allowed'));
    const licensed = world({ automations });
    assert.deepStrictEqual((await planStateOf(ITEM, licensed.deps)).draft.findings, []);
    assert.deepStrictEqual((await planStateOf(ITEM, world({ mayAsk: false }).deps)).draft.findings, [], 'a plan without such a step needs nothing');
});

test('a building block is no plan; an item that starts on a mail may carry one', async () => {
    const { deps } = world({ automations: { block: { id: 'block', userId: 'u1', kind: 'block', definition: supplierRadar() }, 'auto-1': { id: 'auto-1', userId: 'u1', kind: 'automation', definition: supplierRadar() } } });
    await assert.rejects(attachPlan({ item: ITEM, automationId: 'block' }, deps), httpError(404, 'cowork_plan_refused'));
    assert.strictEqual((await attachPlan({ item: { ...ITEM, triggerKind: 'app_event' }, automationId: 'auto-1' }, deps)).automationId, 'auto-1');
});

test('approving stores the plan as it is now, with what it may do, and the item is then up to date', async () => {
    const { deps, state } = world();
    const fingerprint = planFingerprint(supplierRadar());
    const after = await approvePlan({ item: ITEM, fingerprint }, deps);
    assert.strictEqual(state.approvals.length, 1);
    assert.deepStrictEqual(state.approvals[0].definition, supplierRadar());
    assert.deepStrictEqual([state.approvals[0].scheduleId, state.approvals[0].automationId, state.approvals[0].approvedBy, state.approvals[0].fingerprint], ['s1', 'auto-1', 'u1', fingerprint]);
    assert.deepStrictEqual([after.approved?.version, after.upToDate, after.widens], [1, true, []]);
});

test('nobody approves a plan they did not see: a fingerprint of another plan is a conflict, and nothing is stored', async () => {
    const { deps, state } = world();
    await assert.rejects(approvePlan({ item: ITEM, fingerprint: 'a'.repeat(64) }, deps), httpError(409, 'cowork_plan_changed'));
    assert.strictEqual(state.approvals.length, 0);
});

test('a plan with a finding cannot be approved, and the answer says which', async () => {
    const definition = planOf([{ id: 'c', type: 'parallel' }]);
    const { deps, state } = world({ automations: { 'auto-1': { id: 'auto-1', userId: 'u1', kind: 'automation', definition } } });
    await assert.rejects(approvePlan({ item: ITEM, fingerprint: planFingerprint(definition) }, deps),
        (err) => err.status === 422 && err.code === 'cowork_plan_not_allowed' && /runs its steps one after another/.test(err.message));
    assert.strictEqual(state.approvals.length, 0);
});

test('an owner the automation runner would refuse cannot approve: the plan could never run', async () => {
    for (const [refusal, text] of [['not_entitled', /does not have automations/], ['inactive', /can no longer run a plan/]]) {
        const { deps, state } = world({ refusal });
        await assert.rejects(approvePlan({ item: ITEM, fingerprint: planFingerprint(supplierRadar()) }, deps),
            (err) => err.status === 403 && err.code === 'cowork_plan_refused' && text.test(err.message));
        assert.strictEqual(state.approvals.length, 0, refusal);
    }
});

test('approving an item without a plan, or whose automation is gone, is refused', async () => {
    const { deps } = world();
    await assert.rejects(approvePlan({ item: { ...ITEM, planAutomationId: null }, fingerprint: 'a'.repeat(64) }, deps), httpError(409, 'cowork_plan_refused'));
    const gone = world({ automations: {} });
    await assert.rejects(approvePlan({ item: ITEM, fingerprint: 'a'.repeat(64) }, gone.deps), httpError(409, 'cowork_plan_refused'));
});

test('after the automation changes, the item still runs the approved plan and shows what the new one adds', async () => {
    const automations = { 'auto-1': { id: 'auto-1', userId: 'u1', kind: 'automation', definition: supplierRadar() } };
    const { deps } = world({ automations });
    await approvePlan({ item: ITEM, fingerprint: planFingerprint(supplierRadar()) }, deps);

    const changed = supplierRadar();
    changed.steps.push({ id: 'send', type: 'integration_action', tool: 'outlook_compose', inputs: { to: literal('orders@hoekstra-staal.example') } });
    automations['auto-1'] = { ...automations['auto-1'], definition: changed };

    const state = await planStateOf(ITEM, deps);
    assert.strictEqual(state.upToDate, false);
    assert.strictEqual(state.approved?.fingerprint, planFingerprint(supplierRadar()), 'the approved plan did not move');
    assert.deepStrictEqual(state.widens, ['outlook: sends (outlook_compose)', 'It can now send to other people.']);
    assert.deepStrictEqual(state.stepChanges.map((c) => [c.id, c.change]), [['send', 'added']], 'the step list can say which step is new');
});

test('the plan state names the steps that changed, were added or went since the approval, and none while it is the same', async () => {
    const automations = { 'auto-1': { id: 'auto-1', userId: 'u1', kind: 'automation', definition: supplierRadar() } };
    const { deps } = world({ automations });
    const approved = await approvePlan({ item: ITEM, fingerprint: planFingerprint(supplierRadar()) }, deps);
    assert.deepStrictEqual(approved.stepChanges, []);

    const changed = supplierRadar();
    const table = changed.steps.find((s) => s.id === 'table');
    table.datatableId = 'tbl_other_orders';
    changed.steps = changed.steps.filter((s) => s.id !== 'digest');
    changed.edges = changed.edges.filter((e) => e.to !== 'digest');
    automations['auto-1'] = { ...automations['auto-1'], definition: changed };
    const state = await planStateOf(ITEM, deps);
    assert.deepStrictEqual(state.stepChanges.map((c) => [c.id, c.change]), [['table', 'changed'], ['digest', 'removed']]);
    assert.ok(state.stepChanges.every((c) => typeof c.title === 'string' && c.title.length > 0));
});

test('a change that does less does not widen, but the plan is still not the approved one until approved', async () => {
    const automations = { 'auto-1': { id: 'auto-1', userId: 'u1', kind: 'automation', definition: supplierRadar() } };
    const { deps } = world({ automations });
    await approvePlan({ item: ITEM, fingerprint: planFingerprint(supplierRadar()) }, deps);
    const less = supplierRadar();
    less.steps = less.steps.slice(0, 4);
    less.edges = less.edges.slice(0, 4);
    automations['auto-1'] = { ...automations['auto-1'], definition: less };
    const state = await planStateOf(ITEM, deps);
    assert.deepStrictEqual([state.widens, state.upToDate], [[], false]);
});

test('taking the plan off leaves the item without one', async () => {
    const { deps, state } = world();
    await approvePlan({ item: ITEM, fingerprint: planFingerprint(supplierRadar()) }, deps);
    const after = await removePlan({ item: ITEM }, deps);
    assert.strictEqual(state.detached, 1);
    assert.deepStrictEqual(after, { automationId: null, draft: null, approved: null, widens: [], upToDate: false, stepChanges: [], tried: null, wiringFixable: false, stale: false, job: null });
});

test('the last try-out: a plan Cowork made waits for one that passed, a failed one blocks, another automation\'s says nothing', () => {
    const record = (over) => ({ automationId: 'auto-1', fingerprint: 'fp-1', tryId: 'try-1', status: 'passed', required: true, summary: null, problems: [], rounds: 1, at: '', ...over });
    assert.strictEqual(triedOf(record(), 'auto-1', 'fp-1').blocksApproval, false, 'it passed for exactly this plan');
    assert.deepStrictEqual([triedOf(record(), 'auto-1', 'fp-2').current, triedOf(record(), 'auto-1', 'fp-2').blocksApproval], [false, true], 'the plan changed since');
    assert.strictEqual(triedOf(record({ status: 'failed', required: false }), 'auto-1', 'fp-1').blocksApproval, true, 'a failed try-out of this plan blocks');
    assert.strictEqual(triedOf(record({ status: 'failed', required: false }), 'auto-1', 'fp-2').blocksApproval, false, 'of another version it does not');
    assert.strictEqual(triedOf(record(), 'auto-2', 'fp-1'), null);
    assert.strictEqual(triedOf(null, 'auto-1', 'fp-1'), null);
});

test('the try-out says what Cowork fixed in the wiring of exactly this plan, in its titles', () => {
    const record = { automationId: 'auto-1', fingerprint: 'fp-1', tryId: null, status: 'passed', required: false, summary: null, problems: [], rounds: 1, at: '', wiring: [{ kind: 'waits', stepId: 'tell', otherId: 'ai' }] };
    const titles = new Map([['tell', 'Notification'], ['ai', 'AI step']]);
    assert.deepStrictEqual(triedOf(record, 'auto-1', 'fp-1', titles)?.wiringFixed, [{ kind: 'waits', step: 'Notification', other: 'AI step' }]);
    assert.deepStrictEqual(triedOf(record, 'auto-1', 'fp-2', titles)?.wiringFixed, [], 'about another version of the plan: nothing');
    assert.deepStrictEqual(triedOf({ ...record, wiring: undefined }, 'auto-1', 'fp-1', titles)?.wiringFixed, []);
});

test('approval waits for the try-out a plan Cowork made needs; what Cowork proves itself does not', async () => {
    const { deps } = world();
    const fp = (await planStateOf(ITEM, deps)).draft.fingerprint;
    deps.tryOf = async () => ({ automationId: 'auto-1', fingerprint: fp, tryId: 't', status: 'failed', required: true, summary: null, problems: ["'X' failed (error)."], rounds: 3, at: '' });
    await assert.rejects(approvePlan({ item: ITEM, fingerprint: fp }, deps), (e) => e.status === 422 && e.code === 'cowork_plan_untried' && /'X' failed/.test(e.message));
    await approvePlan({ item: ITEM, fingerprint: fp, proven: true }, deps);
});

test('a try-out left "running" (its screen was closed) is read once more, so an approval is not refused for a try-out that ended', async () => {
    const { deps } = world();
    const fp = (await planStateOf(ITEM, deps)).draft.fingerprint;
    let record = { automationId: 'auto-1', fingerprint: fp, tryId: 'run-1', status: 'running', required: true, summary: null, problems: [], rounds: 1, at: '' };
    const settled = [];
    deps.tryOf = async () => record;
    deps.settleTry = async (item, tryId) => { settled.push([item.id, tryId]); record = { ...record, status: 'passed' }; };
    const state = await planStateOf(ITEM, deps);
    assert.deepStrictEqual(settled, [['s1', 'run-1']]);
    assert.strictEqual(state.tried.status, 'passed');
    await approvePlan({ item: ITEM, fingerprint: fp }, deps);
});

test('a run that cannot be read keeps the try-out as it is: the plan still reads', async () => {
    const { deps } = world();
    const fp = (await planStateOf(ITEM, deps)).draft.fingerprint;
    deps.tryOf = async () => ({ automationId: 'auto-1', fingerprint: fp, tryId: 'run-1', status: 'running', required: true, summary: null, problems: [], rounds: 1, at: new Date().toISOString() });
    deps.settleTry = async () => { throw new Error('run gone'); };
    assert.strictEqual((await planStateOf(ITEM, deps)).tried.status, 'running');
});

// ── What it was made from, its job, and what an approval does ──

const { briefHashOf } = require('../core/cowork/plan/planBrief.mts');
const FP = planFingerprint(supplierRadar());
const runningJob = /** @type {any} */ ({ scheduleId: 's1', jobId: 'j1', kind: 'make', status: 'running', phase: 'trying', progress: { round: 1, steps: [], step: null }, briefHash: null, automationId: 'auto-1', tryId: 'run-1', errorCode: null, errorText: null, summary: null, startedAt: '2026-12-01T09:00:00.000Z', finishedAt: null });

test('a plan made from older instructions than the saved ones says so, and cannot be approved', async () => {
    const { deps, state } = world();
    const item = { ...ITEM, prompt: 'English, four lines.', planBriefHash: briefHashOf({ prompt: 'French, three lines.' }) };
    assert.strictEqual((await planStateOf(item, deps)).stale, true);
    await assert.rejects(approvePlan({ item, fingerprint: FP }, deps), (e) => e.status === 409 && e.code === 'cowork_plan_stale' && /Make the steps again/.test(e.message));
    assert.deepStrictEqual(state.approvals, []);
    const same = { ...item, prompt: 'French, three lines.' };
    assert.strictEqual((await planStateOf(same, deps)).stale, false);
    assert.strictEqual((await approvePlan({ item: same, fingerprint: FP }, deps)).upToDate, true);
});

test('one that never said what it was made from (named by hand, from a template) is approved as before; a proof of Cowork\'s own passes by', async () => {
    const { deps } = world();
    assert.strictEqual((await approvePlan({ item: { ...ITEM, prompt: 'x', planBriefHash: null }, fingerprint: FP }, deps)).upToDate, true);
    const older = world();
    assert.strictEqual((await approvePlan({ item: { ...ITEM, prompt: 'x', planBriefHash: 'older' }, fingerprint: FP, proven: true }, older.deps)).upToDate, true);
});

test('while the steps are being made nothing is approved, named or taken off, and the job comes with the plan', async () => {
    const { deps, state } = world();
    deps.jobOf = async () => runningJob;
    const seen = await planStateOf(ITEM, deps);
    assert.deepStrictEqual([seen.job.status, seen.job.phase, seen.job.tryId], ['running', 'trying', 'run-1']);
    for (const act of [() => approvePlan({ item: ITEM, fingerprint: FP }, deps), () => attachPlan({ item: ITEM, automationId: 'auto-1' }, deps), () => removePlan({ item: ITEM }, deps)]) {
        await assert.rejects(act(), httpError(409, 'cowork_plan_making'));
    }
    assert.deepStrictEqual([state.approvals, state.attached, state.detached], [[], null, 0]);
});

test('a test that belongs to a making that runs is left to it; one nobody can be running any more is closed as not finished', async () => {
    const record = (over) => ({ automationId: 'auto-1', fingerprint: FP, tryId: null, status: 'running', required: true, summary: null, problems: [], rounds: 1, at: '2026-12-01T09:00:00.000Z', ...over });
    const closed = [];
    const { deps } = world();
    Object.assign(deps, { tryOf: async () => record(), closeTry: async (...a) => { closed.push(a); }, now: () => new Date('2026-12-01T09:05:00.000Z') });
    deps.jobOf = async () => runningJob;
    assert.strictEqual((await planStateOf(ITEM, deps)).tried.status, 'running');
    assert.deepStrictEqual(closed, []);
    deps.jobOf = async () => null;
    const cut = (await planStateOf(ITEM, deps)).tried;
    assert.deepStrictEqual([cut.status, cut.blocksApproval, closed.length], ['untried', true, 1]);
    deps.now = () => new Date('2026-12-01T09:00:20.000Z');
    assert.strictEqual((await planStateOf(ITEM, deps)).tried.status, 'running', 'one that only just started may still be named');
});

test('the test says which run it is, so a page that did not start it can follow it', async () => {
    const { deps } = world();
    deps.tryOf = async () => ({ automationId: 'auto-1', fingerprint: FP, tryId: 'run-7', status: 'passed', required: true, summary: null, problems: [], rounds: 1, at: '' });
    assert.strictEqual((await planStateOf(ITEM, deps)).tried.tryId, 'run-7');
});

test('an approval says where it leaves the task; one of Cowork\'s own changes nothing of that', async () => {
    const { deps } = world();
    deps.activate = async () => 'choose_time';
    assert.strictEqual((await approvePlan({ item: ITEM, fingerprint: FP }, deps)).activation, 'choose_time');
    const own = world();
    own.deps.activate = async () => { throw new Error('not asked'); };
    assert.strictEqual((await approvePlan({ item: ITEM, fingerprint: FP, proven: true }, own.deps)).activation, undefined);
});
