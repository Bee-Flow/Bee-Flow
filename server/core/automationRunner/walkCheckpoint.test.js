'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
require('../../testUtils/routeHarness').recordDb();
const { makeMemoryRunStore } = require('../../testUtils/memoryRunStore');
const { installRunnerStoreStubs } = require('../automationRunner.testkit');

const mem = makeMemoryRunStore();
const { storeStub, stub } = installRunnerStoreStubs();
Object.assign(storeStub, mem.methods, {
    getRunsInChain: async root => [...mem.runs.values()].filter(r => r.rootRunId === root),
    getRunStepsForChain: async root => mem.methods.getRunStepsForRuns((await storeStub.getRunsInChain(root)).map(r => r.id)),
    listLiveRunTableIdsForRuns: async () => [],
    getSubscriptionsForProvider: async () => [],
    createRun: async a => Object.assign(await mem.methods.createRun(a), {
        profile: a.runProfile, isTest: !!a.isTest, startedByUserId: a.startedByUserId, rootStepId: a.rootStepId,
    }),
});
stub(require.resolve('../../utils/emailService'), { getServiceEmailConfig: async () => ({ configured: false }) });
const runner = require('../automationRunner');
const notifications = require('../../stores/notificationStore');
const sent = [];
beforeEach(() => {
    mem.reset();
    sent.length = 0;
    notifications.createNotification = async ({ title }) => {
        if (title.startsWith('event-')) sent.push(title);
    };
});

const set = id => ({ id, type: 'set', fields: { done: { kind: 'literal', value: true } } });
const note = id => ({ id, type: 'notification', title: 'event-' + id, body: 'Test', channels: ['notification'] });
const approval = { id: 'approve', type: 'approval', prompt: 'Continue?' };
const form = { id: 'page', type: 'form_page', mode: 'input', form: { fields: [{ name: 'answer', type: 'text' }] } };
const edge = (from, to, label) => ({ from, to, label });
async function confirmed(a, id, options) {
    const opts = { triggerKind: 'manual_step', startedByUserId: 'owner', ...options };
    const { planToken } = await runner.planPartialRun(a, id, opts);
    return runner.runPartial(a, id, { ...opts, planToken, confirmSideEffects: true });
}
const rows = id => mem.stepsByRun.get(id);
const ids = id => rows(id).map(s => s.stepId);
function flow(steps, edges, overrides = {}) {
    const definition = { trigger: { id: 't', type: 'trigger', kind: 'manual' }, steps, edges, ...overrides };
    mem.automation = { id: 'flow', version: 1, userId: 'owner', triggerType: 'manual', title: 'Checkpoint', definition };
    return mem.automation;
}

async function resume(run, id, decision = null) {
    // Drop every object identity just as a round trip through JSONB does.
    const row = mem.runs.get(run.id);
    row.profile = JSON.parse(JSON.stringify(row.profile));
    assert.equal(row.profile.walk.boundary, id);
    return runner.resumeFromStep(run.id, id, { userId: 'owner', decision });
}

for (const waitFirst of [true, false]) {
    test('a deferred wait and parallel send each run once with approval ' + (waitFirst ? 'after' : 'before') + ' the wait', async t => {
        // The real Wait uses an unref'd timer; keep this test alive until it wakes.
        const timer = setInterval(() => {}, 1000);
        t.after(() => clearInterval(timer));
        const steps = [{ id: 'wait', type: 'wait', seconds: 1 }, set('prep'), note('notify'), approval, set('after')];
        const edges = [edge('t', 'wait'), edge('t', 'prep'), edge('wait', waitFirst ? 'approve' : 'notify'),
            edge('prep', waitFirst ? 'notify' : 'approve'), edge('approve', 'after'), edge('notify', 'after')];
        const pause = await runner.executeAutomation(flow(steps, edges));
        assert.equal(pause.status, 'awaiting_approval');
        assert.deepEqual(sent, waitFirst ? ['event-notify'] : []);
        const run = await resume(pause, 'approve');
        assert.equal(run.status, 'success');
        assert.deepEqual(sent, ['event-notify']);
        assert.equal([...ids(pause.id), ...ids(run.id)].filter(id => id === 'wait').length, 1);
        assert.equal(ids(run.id).at(-1), 'after');
    });
}

for (const mode of ['only', 'from', 'upTo']) {
    test(mode + ' keeps the requested path across an approval and a second form pause', async () => {
        const a = flow([approval, note('sibling'), form, set('target'), set('tail')],
            [edge('t', 'approve'), edge('t', 'sibling'), edge('approve', 'page'), edge('page', 'target'), edge('target', 'tail')]);
        const pause = await confirmed(a, 'target', { mode });
        const next = await resume(pause, 'approve');
        assert.equal(next.status, 'awaiting_form');
        const run = await resume(next, 'page', { answer: 'yes' });
        assert.equal(run.status, 'success');
        assert.deepEqual(ids(run.id), ['page', 'target', ...(mode === 'from' ? ['tail'] : [])]);
        assert.deepEqual(sent, []);
    });

    test(mode + ' reports an unreachable target after a pause and never sends on a different branch', async () => {
        const a = flow([approval, { id: 'split', type: 'condition', expr: 'false' }, set('target'), note('alternative')],
            [edge('t', 'approve'), edge('approve', 'split'), edge('split', 'target', 'then'), edge('split', 'alternative', 'else')]);
        const pause = await confirmed(a, 'target', { mode });
        const run = await resume(pause, 'approve');
        assert.equal(run.errorClass, 'partial_target_unreachable');
        assert.deepEqual(sent, []);
    });
}

for (const mode of ['only', 'upTo']) {
    for (const recovery of ['on_error', 'continue']) {
        test(mode + ' ends at the target after a handled error via ' + recovery, async () => {
            const parse = { id: 'read', type: 'parse_json', sourceRef: 'trigger.output.raw', fields: [{ name: 'id', path: 'id' }] };
            const onError = recovery === 'on_error';
            const a = flow([parse, note('recover')], [edge('t', 'read'), edge('read', 'recover', onError ? 'on_error' : undefined)],
                onError ? {} : { runPolicy: { retry: { then: 'continue' } } });
            const run = await confirmed(a, 'read', { mode, triggerPayload: { raw: 'invalid' } });
            assert.deepEqual(rows(run.id).map(s => [s.stepId, s.status]), [['read', 'handled_error']]);
            assert.deepEqual(sent, []);
        });
    }
}

test('from continues past the target on its own branch when a descendant pauses', async () => {
    const a = flow([note('target'), approval, note('tail'), set('other'), note('sibling')],
        [edge('t', 'target'), edge('t', 'other'), edge('target', 'approve'), edge('approve', 'tail'), edge('other', 'sibling')]);
    const pause = await confirmed(a, 'target', { mode: 'from' });
    const run = await resume(pause, 'approve');
    assert.equal(run.status, 'success');
    assert.deepEqual(sent, ['event-target', 'event-tail']);
});

test('missing checkpoint coordinates never turn a partial pause into an unrestricted execution', async () => {
    const a = flow([approval, note('tail')], [edge('t', 'approve'), edge('approve', 'tail')]);
    const pause = await confirmed(a, 'approve', { mode: 'only' });
    delete mem.runs.get(pause.id).profile.walk.pending;
    await assert.rejects(() => resume(pause, 'approve'), /checkpoint/);
    assert.deepEqual(sent, []);
});

for (const secondary of [false, true]) {
    test((secondary ? 'secondary' : 'primary') + ' schedule keeps the exact UTC slot and original firing time through a pause', async () => {
        const lookup = path => ({ kind: 'ref', path: 'trigger.' + path });
        const echo = id => ({ id, type: 'set', fields: { root: lookup('id'), scheduled: lookup('schedule.scheduledFor'), fired: lookup('firedAt') } });
        const schedule = { cron: '30 2 * * *', tz: 'Europe/Amsterdam' };
        const daily = { id: 'daily', type: 'trigger', kind: 'schedule', schedule };
        const a = flow([echo('before'), approval, echo('after')], [edge('daily', 'before'), edge('before', 'approve'), edge('approve', 'after')],
            secondary ? { triggers: [daily] } : { trigger: daily });
        // The second 02:30 after the clock went back, with delayed delivery.
        const scheduledFor = '2026-10-25T01:30:00.000Z';
        const pause = await runner.executeAutomation(a, {
            triggerKind: 'schedule', triggerPayload: { now: '2026-10-25T01:33:08.000Z' }, mode: 'live',
            ...(secondary ? { rootStepId: 'daily' } : {}),
            schedule: { ...schedule, ...(secondary ? { id: 'slot' } : {}), scheduledFor },
        });
        const before = rows(pause.id).find(r => r.stepId === 'before').output;
        assert.equal(before.scheduled, scheduledFor);
        assert.equal(before.root, 'daily');
        const run = await resume(pause, 'approve');
        assert.deepEqual(rows(run.id).find(r => r.stepId === 'after').output, before);
    });
}

test('a whole retry never reads the old attempt after a pause, even when its history disappears', async () => {
    const prior = await runner.executeAutomation(flow(
        [set('old'), { id: 'fail', type: 'stop_error', message: 'Previous failure' }],
        [edge('t', 'old'), edge('old', 'fail')],
    ));
    assert.equal(prior.status, 'error');
    const read = id => ({ id, type: 'set', fields: {
        stale: { kind: 'ref', path: 'steps.old.output.done' },
        fresh: { kind: 'ref', path: 'steps.keep.output.done' },
    } });
    const updated = flow([set('keep'), approval, read('first'), form, read('last')], [
        edge('t', 'keep'), edge('keep', 'approve'), edge('approve', 'first'), edge('first', 'page'), edge('page', 'last'),
    ]);
    updated.version = 2;
    const retry = await runner.executeAutomation(updated, { parentRunId: prior.id });
    assert.equal(retry.status, 'awaiting_approval');
    const next = await resume(retry, 'approve');
    assert.equal(next.status, 'awaiting_form');
    const result = rows(next.id).find(r => r.stepId === 'first').output;
    assert.equal(result.fresh, true);
    assert.notEqual(result.stale, true);
    mem.runs.delete(prior.id);
    const last = await resume(next, 'page', { answer: 'yes' });
    assert.equal(last.status, 'success');
    assert.deepEqual(rows(last.id).find(r => r.stepId === 'last').output, result);
});

test('missing history inside a journey still blocks its continuation', async () => {
    const start = await runner.executeAutomation(flow([approval, form], [edge('t', 'approve'), edge('approve', 'page')]));
    const child = await resume(start, 'approve');
    mem.runs.delete(start.id);
    await assert.rejects(resume(child, 'page'), { code: 'resume_history_missing' });
});

test('a seeded partial run keeps inputs from later pages of the selected run through a new pause', async () => {
    const echo = { id: 'read', type: 'set', fields: { recorded: { kind: 'ref', path: 'steps.recorded.output.done' } } };
    const a = flow([approval, set('recorded'), form, echo], [
        edge('t', 'approve'), edge('approve', 'recorded'), edge('recorded', 'page'), edge('page', 'read'),
    ]);
    const root = await runner.executeAutomation(a);
    const second = await resume(root, 'approve');
    const original = await resume(second, 'page', { answer: 'yes' });
    assert.equal(rows(original.id).find(r => r.stepId === 'read').output.recorded, true);
    const retry = await confirmed(a, 'page', { mode: 'from', seedRunId: root.id });
    assert.equal(retry.status, 'awaiting_form');
    assert.deepEqual(ids(retry.id), ['page']);
    const last = await resume(retry, 'page', { answer: 'again' });
    assert.equal(last.status, 'success', last.error);
    assert.equal(rows(last.id).find(r => r.stepId === 'read').output.recorded, true);
});

test('a partial pause uses exact attempts from multiple runs and refuses missing or unreadable rows', async t => {
    const echo = { id: 'read', type: 'set', fields: {
        first: { kind: 'ref', path: 'steps.first.output.value' },
        last: { kind: 'ref', path: 'steps.last.output.value' },
    } };
    const a = flow([set('first'), set('last'), form, approval, echo], [
        edge('t', 'first'), edge('first', 'last'), edge('last', 'page'), edge('page', 'approve'), edge('approve', 'read'),
    ]);
    const sources = [];
    for (const [stepId, value] of [['first', 'older'], ['last', 'newer']]) {
        const run = await mem.methods.createRun({ automationId: a.id, userId: a.userId, triggerKind: 'manual' });
        sources.unshift(run);
        await mem.methods.recordRunStep({ runId: run.id, stepId, status: 'success', attempts: 2, output: { value } });
    }
    t.mock.method(storeStub, 'getRunsForAutomation', async () => sources);
    const partial = await confirmed(a, 'page', { mode: 'from' });
    assert.deepEqual(ids(partial.id), ['page']);
    const [newer, older] = sources;
    const earlier = rows(older.id).pop();
    await mem.methods.recordRunStep({ ...earlier, attempts: 3, output: { value: 'later attempt' } });
    await assert.rejects(() => resume(partial, 'page'), { code: 'resume_history_missing' });
    await mem.methods.recordRunStep(earlier);
    newer.userId = 'another-owner';
    await assert.rejects(() => resume(partial, 'page'), { code: 'resume_history_missing' });
    newer.userId = a.userId;
    const next = await resume(partial, 'page', { answer: 'yes' });
    const final = await resume(next, 'approve');
    assert.equal(final.status, 'success', final.error);
    assert.deepEqual(rows(final.id).find(r => r.stepId === 'read').output, { first: 'older', last: 'newer' });
});
