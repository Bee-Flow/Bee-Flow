'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
require('../../testUtils/routeHarness').recordDb();
const { makeMemoryRunStore } = require('../../testUtils/memoryRunStore');
const { installRunnerStoreStubs } = require('../automationRunner.testkit');
const { storeStub } = installRunnerStoreStubs();
const { executeAutomation } = require('../automationRunner');
const { requestCancel } = require('./cancellation');
const { execParallel } = require('./execFlow');
const { RunCancelledError } = require('./runCancelled.mts');
const notifications = require('../../stores/notificationStore');

const mem = makeMemoryRunStore();
beforeEach(() => {
    mem.reset();
    Object.assign(storeStub, mem.methods, {
        requestCancelRun: async id => Object.assign(mem.runs.get(id), { cancelRequested: true }),
    });
});

const note = id => ({ id, type: 'notification', title: id, body: 'Test', channels: ['notification'] });

function runSteps(...steps) {
    const trigger = { id: 't', type: 'trigger', kind: 'manual' };
    const edges = steps.map(({ id }, index) => ({ from: index ? steps[index - 1].id : trigger.id, to: id }));
    return executeAutomation({
        id: 'cancel', title: 'Cancel', version: 1, userId: 'owner', triggerType: 'manual',
        definition: { trigger, steps, edges },
    }, { triggerKind: 'manual', mode: 'live' });
}

for (const local of [false, true]) {
    const cancel = id => local ? requestCancel(id) : storeStub.requestCancelRun(id);
    const origin = local ? 'local' : 'cross-worker';

    test(origin + ' cancellation during a step does not announce or run its successor', async () => {
        const sent = [];
        notifications.createNotification = async ({ title }) => {
            if (title === 'first') await cancel([...mem.runs.keys()][0]);
            if (title === 'first' || title === 'next') sent.push(title);
        };
        const run = await runSteps(note('first'), note('next'));
        assert.equal(run.status, 'cancelled');
        assert.deepEqual(sent, ['first']);
        assert.deepEqual(mem.stepsByRun.get(run.id).map(s => [s.stepId, s.status]), [['first', 'success']]);
    });

    test(origin + ' cancellation while opening the running row closes it before dispatch', async () => {
        storeStub.recordRunStep = async row => {
            await mem.methods.recordRunStep(row);
            if (row.status === 'running') await cancel(row.runId);
        };
        const sent = [];
        notifications.createNotification = async ({ title }) => sent.push(title);
        const run = await runSteps(note('first'));
        assert.equal(run.status, 'cancelled');
        assert.ok(!sent.includes('first'));
        const rows = mem.stepsByRun.get(run.id);
        assert.deepEqual(rows.map(s => [s.stepId, s.status]), [['first', 'cancelled']]);
        assert.ok(rows[0].finishedAt);
    });
}

test('a user-defined stop message cannot cancel a run', async () => {
    const run = await runSteps({ id: 'fail', type: 'stop_error', message: 'Run cancelled' });
    assert.equal(run.status, 'error');
    assert.equal(run.errorClass, 'stop_error');
    assert.equal(mem.stepsByRun.get(run.id)[0].status, 'error');
});

test('a soft-failing parallel branch propagates a tagged cancellation only', async () => {
    const run = error => execParallel({ branches: [[note('first')]] }, {}, {}, 'live', async () => { throw error; });
    await assert.rejects(run(new RunCancelledError()), RunCancelledError);
    const ordinary = await run(new Error('Run cancelled'));
    assert.equal(ordinary.output.branches[0].status, 'error');
});
