'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const database = require('../../testUtils/automationRunDatabase').automationRunDatabase();
const { runs, runner, create } = database;
const store = require('../../stores/automationStore/durableWaits');
const { resumeFromStep } = require('./resume');
const { HttpError } = require('../http/errors');
const { ContinuationRefused } = require('./heldDefinitions');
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
    const abandoned = await store.claimDueWaits();
    assert.equal(abandoned.length, 1);
    const { lease, ...claimed } = abandoned[0];
    assert.ok(lease);
    assert.deepEqual(claimed, { id: paused.id, status: 'awaiting_time', stepId: 'wait' });
    assert.deepEqual(await store.claimDueWaits(), []);
    await database.pg.query("UPDATE automation_runs SET wait_retry_at = NOW() - INTERVAL '1 second' WHERE id = $1", [paused.id]);
    const refusal = { code: 'automation_owner_inactive', summary: 'Permission denied.' };
    assert.equal(await store.refuseDurableWait(handoff, refusal, lease), null);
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

test('a crash just after callback admission resumes the same child and preserves its decision', async () => {
    const { claimQueuedRun } = require('../../stores/automationStore/queueRecovery');
    const { restartQueued } = require('./queueRecovery');
    const paused = await run('lost-after-commit', callback, 'live', {
        ...after, fields: { approved: field('steps.wait.output.data.approved') },
    });
    const { token } = (await rotate(req(paused.id), makeRes())).body;
    const original = database.storeStub.createRun;
    let child;
    try {
        database.storeStub.createRun = async args => {
            child = await original(args);
            throw new Error('test worker stopped after commit');
        };
        await assert.rejects(resumeCallback(paused.id, token, { approved: true }), /stopped after commit/);
    } finally {
        database.storeStub.createRun = original;
    }
    assert.equal(child.status, 'queued');
    assert.equal(await resumeCallback(paused.id, token, {}), false);
    await database.pg.query("UPDATE automation_runs SET last_heartbeat_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [child.id]);
    const claim = await claimQueuedRun(60000, child.id, child.automationId);
    assert.ok(claim);
    await restartQueued(claim);
    assert.equal((await childOf(paused.id)).id, child.id);
    const steps = await runs.getRunSteps(child.id);
    assert.deepEqual(steps.filter(s => s.stepId === 'after').map(s => s.output.approved), [true]);
    assert.equal((await runs.getRunsInChain(paused.id)).length, 2);
    assert.equal(await claimQueuedRun(0, child.id, child.automationId), null);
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
    const previousHandoff = { kind: 'callback', id: paused.id, ...previous };
    await assert.rejects(continueWait(previousHandoff), { code: 'run_changed' });
    assert.equal(await store.refuseDurableWait(previousHandoff, { code: 'resume_owner_changed', summary: 'Owner changed.' }, null), null);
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
    // Another replica can receive the callback between sending the POST
    // and committing the pause. A valid sender must be told to retry.
    await runs.updateRun(paused.id, { status: 'running', awaitingStepId: null });
    assert.equal((await call(mintCallbackToken(), {})).status, 404);
    const early = await call(token, { success: true });
    assert.equal(early.status, 503);
    assert.equal(early.headers.get('retry-after'), '1');
    assert.equal((await runs.getRunsInChain(paused.id)).length, 1);
    await runs.updateRun(paused.id, { status: 'awaiting_callback', awaitingStepId: 'wait' });
    assert.equal((await call(token, { field: { child: 1 } })).status, 400);
    assert.equal((await call(token, { field: 'a'.repeat(4100) })).status, 400);
    const accepted = await call(token, { success: true });
    assert.equal(accepted.status, 202, accepted.text);
    assert.deepEqual(accepted.body, { accepted: true });
    await childOf(paused.id);
    assert.equal((await call(token, {})).status, 404);
});

async function waitingCallback(id) {
    const paused = await run(id, callback);
    const token = mintCallbackToken();
    assert.ok(await store.replaceCallbackToken(paused.id, 'wait', callbackHash(token)));
    return { id: paused.id, token };
}

async function assertWaitFailed(id, reason) {
    const parent = await runs.getRun(id);
    assert.equal(parent.status, 'error');
    assert.equal(parent.errorClass, reason);
    assert.ok(parent.summary);
    assert.equal(parent.error, parent.summary);
    assert.equal(parent.awaitingStepId, null);
    assert.equal((await runs.getRunSteps(id)).find(s => s.stepId === 'wait').status, 'error');
    assert.equal((await runs.getRunsInChain(id)).length, 1);
}

test('revoking the owner closes timers and verified callbacks even if access is restored later', async t => {
    const timed = await run('revoked-timer', timer);
    const { id, token } = await waitingCallback('revoked-callback');
    await due(timed.id);
    const disabled = t.mock.method(require('../../stores/userStore'), 'getUser', async () => ({ status: 'disabled' }));
    await processDueWaits();
    assert.equal(await resumeCallback(id, mintCallbackToken(), {}), false);
    assert.equal((await runs.getRun(id)).status, 'awaiting_callback');
    assert.equal(await resumeCallback(id, token, {}), false);
    disabled.mock.restore();
    await processDueWaits();
    assert.equal(await resumeCallback(id, token, {}), false);
    assert.equal(await store.liveCallback(id), null);
    for (const runId of [timed.id, id]) await assertWaitFailed(runId, 'automation_owner_inactive');
});

test('missing resume inputs and policy refusals fail the original leg with a safe reason', async t => {
    const failures = new Map();
    for (const code of ['resume_owner_changed', 'resume_version_missing', 'resume_automation_missing',
        'resume_history_missing', 'continuation_refused']) {
        const { id } = await run(code, timer);
        await due(id);
        failures.set(code, id);
    }
    t.mock.method(database.storeStub, 'getAutomation', async code => {
        if (code === 'continuation_refused') throw new ContinuationRefused('private detail');
        throw new HttpError(409, code, 'private detail');
    });
    await processDueWaits();
    for (const [code, id] of failures) {
        await assertWaitFailed(id, code);
        assert.doesNotMatch((await runs.getRun(id)).summary, /private detail/);
    }
});

test('temporary verification and capacity failures leave the timer and callback usable', async t => {
    const timed = await run('temporary-timer', timer);
    const { id, token } = await waitingCallback('temporary-callback');
    await due(timed.id);
    const outage = t.mock.method(require('../../stores/userStore'), 'getUser', async () => { throw new Error('unavailable'); });
    await processDueWaits();
    await assert.rejects(resumeCallback(id, token, {}), { code: 'automation_owner_unavailable' });
    outage.mock.restore();
    assert.equal((await runs.getRun(timed.id)).status, 'awaiting_time');
    assert.deepEqual(await store.claimDueWaits(), []);
    const busy = t.mock.method(database.storeStub, 'getAutomation', async () => {
        throw new HttpError(429, 'automation_queue_full', 'Try again.');
    });
    await assert.rejects(resumeCallback(id, token, {}), { status: 429 });
    busy.mock.restore();
    await database.pg.query("UPDATE automation_runs SET wait_retry_at = NOW() - INTERVAL '1 second' WHERE id = $1", [timed.id]);
    await processDueWaits();
    await childOf(timed.id);
    assert.equal(await resumeCallback(id, token, {}), true);
    await childOf(id);
});

test('a callback expiring during authorization retains its timeout reason', async t => {
    const { id, token } = await waitingCallback('expiry-in-flight');
    t.mock.method(database.storeStub, 'getAutomation', async () => {
        await due(id);
        throw new HttpError(409, 'automation_owner_inactive', 'Revoked.');
    });
    assert.equal(await resumeCallback(id, token, {}), false);
    await processDueWaits();
    await assertWaitFailed(id, 'callback_expired');
});

test('retries rejoin the queue behind timers and expired callbacks already due', async () => {
    const timed = await run('fresh-timer', timer);
    const expired = await run('fresh-expiry', callback);
    await database.pg.query(`UPDATE automation_runs SET awaiting_step_expires_at = NOW() - INTERVAL '2 minutes'
        WHERE id IN ($1, $2)`, [timed.id, expired.id]);
    // More than a minute of batches failed earlier. Their original dates
    // are older but the new waits fell due before the next retry date.
    await database.pg.query(`INSERT INTO automation_runs
        (id, automation_id, version, user_id, trigger_kind, status, awaiting_step_id, awaiting_step_expires_at, wait_retry_at)
        SELECT 'backlog-' || n, 'fresh-timer', 1, 'owner', 'manual', 'awaiting_time', 'wait',
            NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 minute' FROM generate_series(1, 175) AS n`);
    const batch = await store.claimDueWaits();
    assert.equal(batch.length, 25);
    for (const wait of [timed, expired]) assert.ok(batch.some(row => row.id === wait.id));
    await database.pg.query("DELETE FROM automation_runs WHERE id LIKE 'backlog-%'");
    await database.pg.query(`UPDATE automation_runs SET wait_retry_at = NOW() - INTERVAL '1 second'
        WHERE id IN ($1, $2)`, [timed.id, expired.id]);
    await processDueWaits();
    await childOf(timed.id);
    await assertWaitFailed(expired.id, 'callback_expired');
});
