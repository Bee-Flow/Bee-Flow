'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
require('../../testUtils/routeHarness').recordDb();
const { installRunnerStoreStubs } = require('../automationRunner.testkit');
const { storeStub, stub } = installRunnerStoreStubs();
const { executeAutomation } = require('../automationRunner');
const { makeMemoryRunStore } = require('../../testUtils/memoryRunStore');
const notifications = require('../../stores/notificationStore');
const mem = makeMemoryRunStore();
const sent = [];
const calls = [];
const mail = {};
stub(require.resolve('../../utils/emailService'), mail);

beforeEach(() => {
    mem.reset();
    Object.assign(storeStub, mem.methods);
    sent.length = calls.length = 0;
    mail.getServiceEmailConfig = async () => ({ configured: false });
    mail.sendServiceEmail = async () => assert.fail('Unexpected mail');
    notifications.createNotification = async ({ title }) => {
        if (title !== 'A' && title !== 'B') return;
        calls.push(title);
        if (title === 'B') throw Object.assign(new Error('Failure ' + calls.length), { errorClass: 'failure_' + calls.length });
        sent.push(title);
    };
});

const note = title => ({ id: title, type: 'notification', title, channels: ['notification'] });
const each = { overRef: 'trigger.output.items', itemVar: 'item' };
const item = { ...note('send'), title: '{{loop.item}}' };
const edge = (from, to, label = 'on_success') => ({ from, to, label });
const run = async (step, extra = {}) => {
    const definition = {
        trigger: { id: 't', kind: 'manual' }, runPolicy: { retry: { max: 1 } },
        steps: [step], edges: [edge('t', step.id)], ...extra,
    };
    const result = await executeAutomation({
        id: 'flow', version: 1, title: 'Run', userId: 'owner', triggerType: 'manual', definition,
    }, { triggerKind: 'manual', triggerPayload: { items: ['A', 'B'] }, mode: 'live' });
    return { result, rows: mem.stepsByRun.get(result.id) };
};

const layer = {
    trigger: { id: 'input', kind: 'layer_input' }, steps: [note('A'), note('B')],
    edges: [edge('input', 'A'), edge('A', 'B')],
};
for (const part of [
    { type: 'loop', ...each, body: [item] },
    { type: 'parallel', failOnAnyBranchError: true, branches: [[note('A')], [note('B')]] },
    { type: 'call_layer', layerKey: 'layer' },
    { type: 'call_block', blockId: 'block' },
]) {
    test(part.type + ' never replays successful actions after the failing action exhausts its budget', async () => {
        storeStub.getAutomation = async id => id === 'block' ? { userId: 'owner', kind: 'block', publishedVersion: 1 } : null;
        storeStub.getVersionDefinition = async () => layer;
        const { result } = await run({ id: 'outer', ...part }, { layers: { layer } });
        assert.equal(result.status, 'error');
        assert.deepEqual(sent, ['A']);
        assert.deepEqual(calls.sort(), ['A', 'B', 'B']);
    });
}

for (const strict of [false, true]) {
    test('a ' + (strict ? 'strict' : 'permissive') + ' parallel group runs exactly one continuation after retries', async () => {
        const parallel = { id: 'group', type: 'parallel', joinMode: 'all', failOnAnyBranchError: strict,
            branches: [[note('A')], [note('B')]] };
        const steps = [parallel, note('done'), note('recover')];
        const edges = [edge('t', 'group'), edge('group', 'done'), edge('group', 'recover', 'on_error')];
        const { rows } = await run(parallel, { steps, edges, runPolicy: { retry: { max: 1, then: 'continue' } } });
        assert.deepEqual(calls.sort(), ['A', 'B', 'B']);
        const paths = rows.filter(row => ['done', 'recover'].includes(row.stepId));
        assert.deepEqual(paths.map(row => row.stepId), [strict ? 'recover' : 'done']);
        const group = rows.find(row => row.stepId === 'group');
        if (strict) assert.equal(group.status, 'handled_error');
        else assert.deepEqual(group.output.branches.map(row => row.status), ['success', 'error']);
    });
}

for (const [retry, tries] of [[undefined, 2], [{ max: 0 }, 1], [{ max: 2 }, 3]]) {
    test('per-item retry budget = ' + tries + ' total attempts', async () => {
        const { rows } = await run({ ...item, forEach: each, retry });
        assert.deepEqual(calls, ['A', ...Array(tries).fill('B')]);
        assert.equal(rows[0].output.results[1].attempts, tries);
    });
}

test('the last attempt and error branch see the second failure', async () => {
    const action = note('B');
    const capture = { id: 'caught', type: 'set', fields: { reason: { kind: 'ref', path: 'steps.B.error.message' } } };
    const { rows } = await run(action, { steps: [action, capture], edges: [edge('t', 'B'), edge('B', 'caught', 'on_error')] });
    assert.deepEqual(rows.slice(0, 2).map(r => [r.attempts, r.status, r.error, r.errorClass]), [
        [1, 'error', 'Failure 1', 'failure_1'],
        [2, 'handled_error', 'Failure 2', 'failure_2'],
    ]);
    assert.equal(rows[2].output.reason, 'Failure 2');
});

test('the bell and email each get one retry, with independent receipts for each item', async () => {
    require('../../stores/userStore').getUser = async id => ({ id, status: 'active', email: 'owner@example.test' });
    mail.getServiceEmailConfig = async () => ({ configured: true });
    const mails = [];
    mail.sendServiceEmail = async ({ subject }) => {
        mails.push(subject);
        if (mails.length % 2) throw new Error('Try email again');
    };
    notifications.createNotification = async ({ title }) => {
        calls.push(title);
        if (calls.length % 2) throw new Error('Try bell again');
        sent.push(title);
    };
    const { rows } = await run({ ...item, channels: ['notification', 'email'], forEach: each });
    assert.deepEqual(sent, ['A', 'B']);
    assert.deepEqual(mails, ['A', 'A', 'B', 'B']);
    assert.equal(rows[0].output.succeeded, 2);
});

test('no service mailbox gives a partial outcome for either form of iteration', async () => {
    const email = { ...item, channels: ['email'] };
    for (const step of [{ ...email, forEach: each }, { id: 'loop', type: 'loop', ...each, body: [email] }]) {
        const { result, rows } = await run(step);
        assert.equal(result.outcome.code, 'partial');
        assert.equal(rows[0].output.succeeded, 0);
        assert.equal(rows[0].output.skippedCount, 2);
    }
});
