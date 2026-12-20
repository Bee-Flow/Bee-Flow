'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const database = require('../../testUtils/automationRunDatabase').automationRunDatabase();
const { runs, runner, create } = database;
const store = require('../../stores/automationStore/durableWaits');
const { resumeFromStep } = require('./resume');
const { continueWait, resumeCallback, processDueWaits } = require('./waitRecovery');
const { mintCallbackToken, callbackHash } = require('./durableWait.mts');
const { runRoute, makeRes } = require('../../testUtils/routeHandlers');
const router = require('../../routes/automation/webhooksAndRunOps');
const rotate = runRoute(router, 'post', '/runs/:runId/callback-token');
const cancel = runRoute(router, 'post', '/runs/:runId/cancel');

const req = (runId, userId = 'owner') => ({
    params: { runId }, body: {}, query: {}, session: { user: { id: userId } }, protocol: 'https', get: () => 'example.test',
});
const callback = { id: 'wait', type: 'wait', waitMode: 'callback', callbackTimeoutSeconds: 300 };
const timer = { id: 'wait', type: 'wait', waitMode: 'until', until: '2099-12-01T10:00:00+02:00' };
const field = path => ({ kind: 'ref', path });
const first = { id: 'before', type: 'set', fields: { code: field('trigger.output.code') } };
const after = { id: 'after', type: 'set', fields: { code: field('steps.before.output.code'), at: field('steps.wait.output.resumedAt') } };

async function run(id, step, mode = 'live', tail = after) {
    const automation = await create(id, [first, step, tail], [
        { from: 't', to: 'before' }, { from: 'before', to: 'wait' }, { from: 'wait', to: 'after' },
    ]);
    return runner.executeAutomation(automation, { triggerKind: 'manual', mode, triggerPayload: { code: id } });
}

async function due(id) {
    await database.pg.query("UPDATE automation_runs SET awaiting_step_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1", [id]);
}

// The callback route returns immediately after COMMIT. Wait for the worker
// to finish before reading the rest of the history.
async function childOf(id) {
    for (let i = 0; i < 100; i++) {
        const child = await runs.getLatestRunInChain(id);
        if (child.id !== id && !['running', 'queued'].includes(child.status)) {
            assert.equal(child.status, 'success', child.error);
            return child;
        }
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.fail('Continuation did not finish');
}

test('date wait survives losing the worker, consumes a due timer once and restores the checkpoint', async () => {
    const paused = await run('durable-time', timer);
    assert.equal(paused.status, 'awaiting_time', paused.error);
    assert.equal(paused.awaitingStepExpiresAt, '2099-12-01T08:00:00.000Z');
    assert.equal(paused.profile.walk.boundary, 'wait');
    assert.equal(paused.error, null);
    const handoff = { kind: 'time', id: paused.id, stepId: 'wait' };
    await assert.rejects(continueWait(handoff), { code: 'run_changed' });
    assert.deepEqual(await store.claimDueWaits(), []);
    await due(paused.id);
    // The first worker disappears after claiming work and before the handoff.
    assert.deepEqual(await store.claimDueWaits(), [{ id: paused.id, status: 'awaiting_time', stepId: 'wait' }]);
    assert.deepEqual(await store.claimDueWaits(), []);
    await database.pg.query("UPDATE automation_runs SET wait_retry_at = NOW() - INTERVAL '1 second' WHERE id = $1", [paused.id]);
    await processDueWaits();
    const child = await childOf(paused.id);
    assert.equal(child.parentRunId, paused.id);
    const steps = await runs.getRunSteps(child.id);
    assert.deepEqual(steps.map(s => s.stepId).sort(), ['after', 'wait']);
    assert.equal(steps.find(s => s.stepId === 'after').output.code, 'durable-time');
    await processDueWaits();
    await assert.rejects(continueWait(handoff), { code: 'run_changed' });
    assert.equal((await runs.getRunsInChain(paused.id)).length, 2);
});

test('callback tokens rotate once per leg, guard the transaction, and never enter history', async () => {
    const paused = await run('durable-callback', callback, 'live', { ...after, fields: { approved: field('steps.wait.output.data.approved') } });
    assert.equal(paused.status, 'awaiting_callback', paused.error);
    assert.equal((await runs.getRunSteps(paused.id)).find(s => s.stepId === 'wait').status, 'awaiting_callback');
    await assert.rejects(resumeFromStep(paused.id, 'wait'), { code: 'run_changed' });
    const first = await rotate(req(paused.id), makeRes());
    assert.equal(first.statusCode, 200, JSON.stringify(first.body));
    const previous = await store.liveCallback(paused.id);
    const second = await rotate(req(paused.id), makeRes());
    const { token, url } = second.body;
    assert.equal(token.length, 43);
    assert.ok(url.endsWith('/api/automation/waits/' + paused.id + '/callback'));
    assert.equal(url.includes(token), false);
    assert.equal(await resumeCallback(paused.id, first.body.token, {}), false);
    // A worker already authenticated before the rotation still loses the lock.
    await assert.rejects(continueWait({ kind: 'callback', id: paused.id, ...previous }), { code: 'run_changed' });
    assert.equal(await resumeCallback(paused.id, token, { echo: token }), false);
    assert.equal(await resumeCallback(paused.id, token, { approved: true }), true);
    const child = await childOf(paused.id);
    assert.equal(await resumeCallback(paused.id, token, { approved: false }), false);
    assert.equal((await rotate(req(paused.id), makeRes())).statusCode, 409);
    assert.equal(await store.liveCallback(paused.id), null);
    const rows = await runs.getRunSteps(child.id);
    assert.equal(rows.find(s => s.stepId === 'after').output.approved, true);
    const history = JSON.stringify([rows, await runs.getRunSteps(paused.id), await runs.getRunsInChain(paused.id)]);
    for (const value of [first.body.token, token, callbackHash(token)]) assert.ok(!history.includes(value));
});

test('an aborted insertion leaves the callback usable by a replacement worker', async () => {
    const paused = await run('rollback', callback);
    const token = mintCallbackToken();
    const tokenHash = callbackHash(token);
    assert.ok(await store.replaceCallbackToken(paused.id, 'wait', tokenHash));
    const { startGuardedRun } = require('../../stores/automationStore/runHandoff');
    const handoff = { id: paused.id, stepId: 'wait', kind: 'callback', tokenHash };
    await assert.rejects(startGuardedRun({
        automationId: 'rollback', userId: 'owner', version: 1, parentRunId: paused.id, handoff,
    }, async () => { throw new Error('insertion interrupted'); }), /insertion interrupted/);
    assert.equal((await runs.getRun(paused.id)).status, 'awaiting_callback');
    assert.equal(await resumeCallback(paused.id, token, {}), true);
    await childOf(paused.id);
});

test('expiry and cancellation close both the pause and the step without a second run', async () => {
    for (const action of ['expire', 'cancel']) {
        const paused = await run('closing-' + action, callback);
        const token = mintCallbackToken();
        assert.ok(await store.replaceCallbackToken(paused.id, 'wait', callbackHash(token)));
        if (action === 'expire') {
            await due(paused.id);
            assert.equal(await resumeCallback(paused.id, token, {}), false);
            await processDueWaits();
        } else {
            const answer = await cancel(req(paused.id), makeRes());
            assert.equal(answer.statusCode, 202, JSON.stringify(answer.body));
        }
        const closed = await runs.getRun(paused.id);
        const expected = action === 'expire' ? 'error' : 'cancelled';
        assert.equal(closed.status, expected);
        if (action === 'expire') assert.equal(closed.errorClass, 'callback_expired');
        assert.equal((await runs.getRunSteps(paused.id)).find(s => s.stepId === 'wait').status, expected);
        assert.equal(await resumeCallback(paused.id, token, {}), false);
        assert.equal((await runs.getRunsInChain(paused.id)).length, 1);
    }
});

test('dry runs and passed dates continue without storing a wait', async () => {
    const dry = await run('simulated', callback, 'dry_run');
    assert.equal(dry.status, 'success', dry.error);
    assert.equal((await runs.getRunSteps(dry.id)).find(s => s.stepId === 'wait').output._dryRun, true);
    const past = await run('past-date', { ...timer, until: '2000-09-01T10:20:00Z' });
    assert.equal(past.status, 'success', past.error);
});

test('the public callback needs the bearer and a bounded flat payload before consuming the wait', async t => {
    const paused = await run('public-callback', callback);
    const token = mintCallbackToken();
    await store.replaceCallbackToken(paused.id, 'wait', callbackHash(token));
    const app = require('../../testUtils/routeHarness').serve('/api/automation', require('../../routes/automation/events'));
    t.after(app.close);
    const call = (credential, data) => app.call('POST', '/api/automation/waits/' + paused.id + '/callback', {
        headers: { authorization: 'Bearer ' + credential }, body: { data }, user: null,
    });
    assert.equal((await call(mintCallbackToken(), {})).status, 404);
    assert.equal((await call(token, { field: { child: 1 } })).status, 400);
    assert.equal((await call(token, { field: 'a'.repeat(4100) })).status, 400);
    const accepted = await call(token, { success: true });
    assert.equal(accepted.status, 202, accepted.text);
    assert.deepEqual(accepted.body, { accepted: true });
    await childOf(paused.id);
    assert.equal((await call(token, {})).status, 404);
});
