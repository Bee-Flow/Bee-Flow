/**
 * reapStuckRuns against a real Postgres (PGlite): a run row that never left
 * 'queued' is reaped too.
 *
 * A run row is created 'queued' and becomes 'running' only once the run holds
 * the automation's marker — which a webhook or event run may wait five minutes
 * for (runHeartbeat.acquireRunMarker). A worker that dies in that stretch
 * (every deploy is a chance) leaves the row 'queued' for good: the reaper only
 * looked at 'running', retention never deletes an in-flight row, the row sits
 * in the active-runs list, and it keeps reapStuckAutomations' repair clause
 * from ever firing for its automation (that clause requires that no run is
 * running or queued).
 *
 * A queued row has no heartbeat, so it gets its own, longer window: the
 * longest a run may legitimately wait for the marker, plus the stale window.
 *
 * Run: cd server && node --test stores/automationStore/reapStuckRuns.pg.test.js
 */

'use strict';

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { reapStuckRuns } = require('./automations');

before(async () => {
    await require('./core').initDB();
    await pg.query(
        `INSERT INTO automations (id, user_id, title, definition_json, version, is_active, is_draft, needs_first_run_confirm, trigger_type)
         VALUES ('auto-1', 'u1', 'reaper-test', '{}'::jsonb, 1, TRUE, FALSE, FALSE, 'webhook')`,
    );
});
after(close);
afterEach(async () => { await pg.exec('DELETE FROM automation_runs'); });

async function seedRun(id, status, { startedAgo, heartbeatAgo = null }) {
    await pg.query(
        `INSERT INTO automation_runs (id, automation_id, version, user_id, trigger_kind, mode, status, started_at, last_heartbeat_at, root_run_id)
         VALUES ($1, 'auto-1', 1, 'u1', 'webhook', 'live', $2, NOW() - ($3::int * INTERVAL '1 second'),
                 CASE WHEN $4::int IS NULL THEN NULL ELSE NOW() - ($4::int * INTERVAL '1 second') END, $1)`,
        [id, status, startedAgo, heartbeatAgo],
    );
}
const statusOf = async (id) => (await pg.query('SELECT status, error_class FROM automation_runs WHERE id = $1', [id])).rows[0];

const WINDOWS = { staleAfterMs: 6 * 60_000, queuedStaleAfterMs: 11 * 60_000 };

test('a run stuck in "queued" past its window is failed', async () => {
    await seedRun('q-old', 'queued', { startedAgo: 3600 });
    const reaped = await reapStuckRuns(WINDOWS);
    assert.deepStrictEqual(reaped.map(r => r.id), ['q-old'], 'a queued row whose worker died is never cleaned up');
    assert.deepStrictEqual(await statusOf('q-old'), { status: 'error', error_class: 'RunnerDied' });
});

test('a run still waiting for the marker is left alone', async () => {
    // Older than the running window, younger than the queued one: a webhook
    // run that has been waiting for a busy automation for eight minutes.
    await seedRun('q-waiting', 'queued', { startedAgo: 8 * 60 });
    assert.deepStrictEqual(await reapStuckRuns(WINDOWS), []);
    assert.strictEqual((await statusOf('q-waiting')).status, 'queued');
});

test('running rows keep their heartbeat rule', async () => {
    await seedRun('r-dead', 'running', { startedAgo: 3600, heartbeatAgo: 600 });
    await seedRun('r-alive', 'running', { startedAgo: 3600, heartbeatAgo: 10 });
    const reaped = await reapStuckRuns(WINDOWS);
    assert.deepStrictEqual(reaped.map(r => r.id), ['r-dead']);
    assert.strictEqual((await statusOf('r-alive')).status, 'running');
});

test('without a queued window the default still covers the default marker wait', async () => {
    await seedRun('q-7min', 'queued', { startedAgo: 7 * 60 });
    await seedRun('q-1h', 'queued', { startedAgo: 3600 });
    const reaped = await reapStuckRuns();
    assert.deepStrictEqual(reaped.map(r => r.id), ['q-1h']);
});

test('a capped queue refreshes its heartbeat, rechecks cancellation and ignores previews', async () => {
    const { startWithinCapacity } = require('./runCapacity');
    const attempt = runId => startWithinCapacity({ runId, automationId: 'auto-1', userId: 'u1', capacity: 1, requireActive: true });
    await seedRun('busy', 'running', { startedAgo: 1200, heartbeatAgo: 1 });
    await seedRun('wait', 'queued', { startedAgo: 900 });
    assert.equal(await attempt('wait'), false);
    assert.deepEqual(await reapStuckRuns(WINDOWS), []);
    await pg.exec("UPDATE automation_runs SET cancel_requested = TRUE WHERE id = 'wait'");
    assert.equal(await attempt('wait'), 'cancelled');
    await pg.exec("UPDATE automation_runs SET is_test = TRUE WHERE id = 'busy'");
    await seedRun('next', 'queued', { startedAgo: 1 });
    assert.equal(await attempt('next'), true);
    assert.equal((await statusOf('next')).status, 'running');
});

test('a late vault flush cannot overwrite data after the reaper closes the run', async () => {
    const { getRunTokenMap, saveRunTokenMap } = require('./runs');
    await seedRun('stale', 'running', { startedAgo: 3600 });
    const saved = { '[person_1]': 'Synthetic fixture' };
    assert.equal(await saveRunTokenMap('stale', saved), true);
    assert.deepEqual((await reapStuckRuns(WINDOWS)).map(({ id }) => id), ['stale']);
    assert.equal(await saveRunTokenMap('stale', { '[person_1]': 'Late synthetic fixture' }), false);
    assert.deepEqual(await getRunTokenMap('stale'), saved);
});

test('cancelling a queued run closes it immediately and makes one queue place available', async () => {
    const { requestCancelRun } = require('./runs');
    const { requireQueueSpace } = require('./runCapacity');
    await seedRun('running', 'running', { startedAgo: 3600, heartbeatAgo: 1 });
    await pg.exec(`
        INSERT INTO automation_runs (id, automation_id, version, user_id, trigger_kind, mode, status, started_at)
        SELECT 'queue-' || i, 'auto-1', 1, 'u1', 'webhook', 'live', 'queued', NOW() - INTERVAL '1 hour'
        FROM generate_series(1, 100) AS i
    `);
    const check = () => requireQueueSpace(require('./core').pool, { capacity: 1, automationId: 'auto-1' });
    await assert.rejects(check, { code: 'automation_queue_full' });
    assert.equal((await requestCancelRun('running')).status, 'running');
    await assert.rejects(check, { code: 'automation_queue_full' });
    assert.equal((await requestCancelRun('queue-1')).status, 'cancelled');
    assert.equal(await requestCancelRun('queue-1'), null);
    await check();
    assert.ok(!(await reapStuckRuns(WINDOWS)).some(({ id }) => id === 'queue-1'));
});

test('a saved lower cap and a paused trigger are checked again at admission', async () => {
    const { startWithinCapacity } = require('./runCapacity');
    const attempt = () => startWithinCapacity({ runId: 'waiting', automationId: 'auto-1', userId: 'u1', capacity: 3, requireActive: true });
    await seedRun('active', 'running', { startedAgo: 15 });
    await seedRun('waiting', 'queued', { startedAgo: 1 });
    await pg.exec(`UPDATE automations SET definition_json = '{"runPolicy":{"concurrency":"parallel","maxConcurrentRuns":1}}'`);
    assert.equal(await attempt(), false);
    await pg.exec('UPDATE automations SET is_active = FALSE');
    assert.equal(await attempt(), 'inactive');
    assert.equal((await statusOf('waiting')).status, 'queued');
});

test('a queued delivery has one successor, late starts and late cancellation writes lose', async () => {
    const { saveQueueInput, claimQueuedRun, recoverableRuns } = require('./queueRecovery');
    const { updateRun, getRun } = require('./runs');
    const { startWithinCapacity } = require('./runCapacity');
    const { pool } = require('./core');
    await pg.exec("UPDATE automations SET is_active = TRUE, last_status = 'running', running_instance_id = 'old'");
    await seedRun('admitted', 'queued', { startedAgo: 3600 });
    await saveQueueInput(pool, 'admitted', {
        automationId: 'auto-1', userId: 'u1', version: 1, mode: 'live',
        queueInput: { marker: 'old', runOrgId: null, headers: { 'x-example': 'receipt-only' }, stepId: null, decision: null },
    });
    const window = WINDOWS.queuedStaleAfterMs;
    assert.equal(JSON.stringify(await getRun('admitted')).includes('receipt-only'), false);
    assert.deepEqual(await reapStuckRuns(WINDOWS), []);
    assert.deepEqual((await recoverableRuns(window)).map(r => r.id), ['admitted']);
    const claim = await claimQueuedRun(window, 'admitted', 'auto-1');
    assert.equal(claim.headers['x-example'], 'receipt-only');
    assert.equal(await claimQueuedRun(window, 'admitted', 'auto-1'), null);
    assert.equal(await updateRun('admitted', { status: 'cancelled' }, { status: 'queued' }), false);
    const start = queueAttempt => startWithinCapacity({ runId: 'admitted', automationId: 'auto-1', userId: 'u1', capacity: 1, requireActive: true, queueAttempt });
    assert.equal(await start(0), 'cancelled');
    assert.equal(await start(claim.attempt), true);
    assert.equal(await start(claim.attempt), 'cancelled');
    assert.equal((await pg.query("SELECT queue_input FROM automation_runs WHERE id='admitted'")).rows[0].queue_input, null);
    await pg.exec("UPDATE automation_runs SET last_heartbeat_at = NOW() - INTERVAL '1 hour'");
    assert.equal(await claimQueuedRun(window, 'admitted', 'auto-1'), null);
    assert.equal((await reapStuckRuns(WINDOWS)).length, 1);
});

test('a queued wait is never reopened after a change of organisation', async () => {
    const { saveQueueInput, claimQueuedRun } = require('./queueRecovery');
    await seedRun('moved', 'queued', { startedAgo: 3600 });
    await saveQueueInput(require('./core').pool, 'moved', {
        automationId: 'auto-1', userId: 'u1', version: 1, mode: 'live',
        queueInput: { marker: 'first', runOrgId: null, headers: null, stepId: 'step', decision: { resumedAt: '2026-01-01' } },
    });
    await pg.exec("UPDATE automations SET organization_id = 'another'");
    assert.equal(await claimQueuedRun(WINDOWS.queuedStaleAfterMs, 'moved', 'auto-1'), null);
    assert.equal((await reapStuckRuns(WINDOWS)).length, 1);
});
