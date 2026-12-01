// @typecheck
/**
 * Runs that are on the go, in the database (./coworkRunLive.mts, PGlite behind db.js): a run says it is alive and hears
 * that its owner wants it stopped; one that stopped saying so is closed as interrupted, and its item is free again.
 *
 * Run: cd server && node --test stores/coworkRunLive.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { coworkStoreOnPglite } = require('./coworkStore.testkit');

const { pg, store } = coworkStoreOnPglite();

async function running() {
    const s = /** @type {any} */ (await store.createSchedule({ userId: 'u-live', title: 'Radar', prompt: 'p', repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 1e6).toISOString() }));
    const runId = /** @type {string} */ (await store.markRunning(s.id, {}));
    return { id: s.id, runId };
}
const runOf = async (/** @type {string} */ id) => /** @type {any} */ ((await pg.query('SELECT status, outcome_json, error FROM cowork_runs WHERE schedule_id = $1 ORDER BY started_at DESC LIMIT 1', [id])).rows[0]);
const itemOf = async (/** @type {string} */ id) => /** @type {any} */ (await store.getSchedule(id));
const silence = (/** @type {string} */ id) => pg.query(`UPDATE cowork_runs SET heartbeat_at = NOW() - INTERVAL '10 minutes' WHERE schedule_id = $1`, [id]);

test('a run hears its owner\'s stop when it says it is alive', async () => {
    const r = await running();
    assert.deepStrictEqual(await store.beat(r.id), { stop: false });
    assert.deepStrictEqual(await store.requestStop(r.id), [{ id: r.runId, automationRunId: null, silent: false }]);
    assert.deepStrictEqual(await store.beat(r.id), { stop: true });
});

test('a run that stopped saying it is alive is closed as interrupted within minutes; one that says so is left alone', async () => {
    const [gone, alive] = [await running(), await running()];
    await store.beat(gone.id);
    await store.beat(alive.id);
    await silence(gone.id);
    assert.ok(await store.reapStaleRuns({ olderThanMs: 30 * 60_000 }) >= 1);
    assert.deepStrictEqual([(await runOf(gone.id)).status, JSON.parse((await runOf(gone.id)).outcome_json).kind, (await itemOf(gone.id)).lastStatus], ['error', 'interrupted', 'error']);
    assert.deepStrictEqual([(await runOf(alive.id)).status, (await itemOf(alive.id)).lastStatus], ['running', 'running']);
});

test('stopping a run whose server is gone frees its item at once', async () => {
    const r = await running();
    await store.beat(r.id);
    await silence(r.id);
    assert.strictEqual((await store.requestStop(r.id))[0].silent, true);
    assert.strictEqual(await store.releaseSilent(r.id), 1);
    assert.strictEqual((await itemOf(r.id)).lastStatus, 'error');
});

test('an item that says it runs while no run of it is open is freed', async () => {
    const r = await running();
    await pg.query('DELETE FROM cowork_runs WHERE schedule_id = $1', [r.id]);
    await store.reapStaleRuns({});
    assert.strictEqual((await itemOf(r.id)).lastStatus, 'error');
});

test('what its owner ended themselves is neither a success nor a failure', async () => {
    const r = await running();
    await store.markError(r.id, new Error('You stopped this run.'), { runId: r.runId, outcome: { kind: 'stopped' } });
    assert.deepStrictEqual([(await runOf(r.id)).status, (await itemOf(r.id)).lastStatus], ['stopped', 'stopped']);
    assert.deepStrictEqual(await store.getRunStats(r.id).then((s) => [s.success, s.failed]), [0, 0]);
});

test('a failed run its owner puts aside asks nothing any more, once, and its item stops saying it failed', async () => {
    const r = await running();
    await store.markError(r.id, new Error('boom'), { runId: r.runId });
    const which = { scheduleId: r.id, runId: r.runId, userId: 'u-live' };
    assert.ok(await store.dismissFailedRun(which));
    assert.strictEqual((await itemOf(r.id)).lastStatus, 'pending');
    assert.strictEqual(await store.dismissFailedRun(which), null);
});
