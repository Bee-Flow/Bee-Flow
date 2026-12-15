'use strict';

/**
 * POST /runs/:runId/cancel on a run waiting on a form page (pauses F6,
 * run-watch F9, tests-and-docs F2). Before, it answered 409 "cannot be
 * cancelled" and the run sat there until the reaper failed it as FormExpired.
 * Now the waiting leg closes as cancelled ("Closed without an answer"), its
 * paused step row says cancelled, the journey's visitor session ends, and the
 * run stream hears it with the journey's rootRunId.
 *
 * Run: node --test routes/automation/webhooksAndRunOps.cancelForm.test.js
 */
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { makeSwaps } = require('../../testUtils/swaps');
const automationStore = require('../../stores/automationStore');
const userStore = require('../../stores/userStore');
const permissions = require('../../auth/permissions');
const runner = require('../../core/automationRunner');

let RUNS = {};
const calls = { close: [], cancel: [] };
function reset() {
    RUNS = {
        head: { id: 'head', userId: 'user1', automationId: 'a1', status: 'success', rootRunId: 'head', mode: 'live' },
        leg2: { id: 'leg2', userId: 'user1', automationId: 'a1', status: 'awaiting_form', awaitingStepId: 'fp_2', rootRunId: 'head', parentRunId: 'head', mode: 'live', startedByUserId: 'user1' },
    };
    for (const k of Object.keys(calls)) calls[k].length = 0;
}

// No module mocking: functions are swapped ON the module objects for the
// duration of the file and put back after (runs.runsTab.test.js does the same).
const { swap, restore } = makeSwaps();
before(() => {
    swap(automationStore, 'getRun', async (id) => (RUNS[id] ? { ...RUNS[id] } : null));
    swap(automationStore, 'getAutomation', async () => ({ id: 'a1', userId: 'user1', organizationId: 'org1', definition: {} }));
    swap(automationStore, 'getLatestRunInChain', async () => ({ ...RUNS.leg2 }));
    swap(automationStore, 'listSharesForAutomation', async () => []);
    swap(automationStore, 'cancelFormWait', async (id, stepId, summary) => {
        calls.close.push({ id, stepId, summary });
        return Object.assign(RUNS[id], { status: 'cancelled', summary, awaitingStepId: null });
    });
    swap(userStore, 'getUser', async (id) => ({ id, organizationId: 'org2', groups: [] }));
    swap(permissions, 'hasPermissionInOrg', async () => false);
    swap(runner, 'requestCancel', async (id) => { calls.cancel.push(id); return null; });
});

const { runRoute, makeRes } = require('../../testUtils/routeHandlers');
const router = require('./webhooksAndRunOps');
const { onAny } = require('../../core/runEventBus');
after(() => { restore(); setImmediate(() => process.exit(process.exitCode || 0)); });

const cancel = runRoute(router, 'post', '/runs/:runId/cancel');
const req = (runId, userId = 'user1') => ({ params: { runId }, body: {}, query: {}, session: { user: { id: userId } } });

test('a run waiting on a form page is closed without an answer, addressed by the journey head', async () => {
    reset();
    const events = [];
    const off = onAny((e) => events.push(e));
    const res = await cancel(req('head'), makeRes());
    off();
    assert.strictEqual(res.statusCode, 202, JSON.stringify(res.body));
    assert.strictEqual(res.body.run.status, 'cancelled');
    assert.strictEqual(res.body.run.summary, 'Closed without an answer');

    assert.deepStrictEqual(calls.close, [{ id: 'leg2', stepId: 'fp_2', summary: 'Closed without an answer' }]);
    assert.strictEqual(calls.cancel.length, 0, 'no cancel flag for a run with nothing executing');

    const finished = events.filter((e) => e.type === 'run.finished');
    assert.strictEqual(finished.length, 1);
    assert.strictEqual(finished[0].runId, 'leg2');
    assert.strictEqual(finished[0].rootRunId, 'head');
    assert.strictEqual(finished[0].status, 'cancelled');
    assert.strictEqual(finished[0].startedByUserId, 'user1');
});

test('a dry run is closed the same way but streams nothing (dry runs never do)', async () => {
    reset();
    RUNS.leg2.mode = 'dry_run';
    const events = [];
    const off = onAny((e) => events.push(e));
    const res = await cancel(req('leg2'), makeRes());
    off();
    assert.strictEqual(res.statusCode, 202);
    assert.strictEqual(RUNS.leg2.status, 'cancelled');
    assert.deepStrictEqual(events, []);
});

test('an answer won the race, so no cancellation is reported or emitted', async () => {
    reset();
    const events = [];
    const off = onAny((event) => events.push(event));
    const undo = swap(automationStore, 'cancelFormWait', async () => null);
    try {
        const res = await cancel(req('leg2'), makeRes());
        assert.strictEqual(res.statusCode, 409);
        assert.ok(!res.body.accepted);
        assert.deepStrictEqual(events, []);
    } finally { undo(); off(); }
});

test('somebody without act rights on the run is refused, and nothing is closed', async () => {
    reset();
    const res = await cancel(req('leg2', 'stranger'), makeRes());
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(calls.close.length, 0);
});

test('a stale wait must not stop a different page, a continued leg or its active work', async () => {
    reset();
    for (const body of [{ expectedLegId: 'head' }, { expectedStepId: 'wrong-page' }]) {
        const res = await cancel({ ...req('head'), body }, makeRes());
        assert.strictEqual(res.statusCode, 409);
    }
    RUNS.leg2.status = 'running';
    const res = await cancel({ ...req('head'), body: { expectedStepId: 'fp_2' } }, makeRes());
    assert.strictEqual(res.statusCode, 409);
    assert.deepStrictEqual(calls.cancel, []);
    assert.deepStrictEqual(calls.close, []);
});

test('no active row matched the cancellation write, so no acknowledgement is issued', async () => {
    reset();
    RUNS.leg2.status = 'running';
    const res = await cancel(req('head'), makeRes());
    assert.strictEqual(res.statusCode, 409);
    assert.deepStrictEqual(calls.cancel, ['leg2']);
    assert.ok(!res.body.accepted);
});

test('a finished run still cannot be cancelled', async () => {
    reset();
    RUNS.leg2.status = 'success';
    const res = await cancel(req('leg2'), makeRes());
    assert.strictEqual(res.statusCode, 409);
});
