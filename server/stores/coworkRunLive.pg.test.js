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

test('a run hears its owner\'s stop when it says it is alive, and that its row was closed', async () => {
    const r = await running();
    assert.deepStrictEqual(await store.beat(r.runId), { ours: true, stop: false });
    assert.deepStrictEqual(await store.requestStop(r.id), [{ id: r.runId, automationRunId: null, silent: false }]);
    assert.deepStrictEqual(await store.beat(r.runId), { ours: true, stop: true });
    await store.markError(r.id, new Error('You stopped this run.'), { runId: r.runId, outcome: { kind: 'stopped' } });
    assert.strictEqual((await store.beat(r.runId)).ours, false);
});

test('a run that stopped saying it is alive is closed as interrupted within minutes; one that says so is left alone', async () => {
    const [gone, alive] = [await running(), await running()];
    await store.beat(gone.runId);
    await store.beat(alive.runId);
    await silence(gone.id);
    assert.ok(await store.reapStaleRuns({ olderThanMs: 30 * 60_000 }) >= 1);
    assert.deepStrictEqual([(await runOf(gone.id)).status, JSON.parse((await runOf(gone.id)).outcome_json).kind, (await itemOf(gone.id)).lastStatus], ['error', 'interrupted', 'error']);
    assert.deepStrictEqual([(await runOf(alive.id)).status, (await itemOf(alive.id)).lastStatus], ['running', 'running']);
});

test('stopping a run whose server is gone frees its item at once', async () => {
    const r = await running();
    await store.beat(r.runId);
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

const daily = async () => {
    const s = /** @type {any} */ (await store.createSchedule({ userId: 'u-live', title: 'Radar', prompt: 'p', repeatInterval: 'daily', nextRunAt: new Date(Date.now() - 60_000).toISOString() }));
    return { id: /** @type {string} */ (s.id), runId: /** @type {string} */ (await store.markRunning(s.id, { due: true })) };
};

test('a run closed for its silence is never run again by itself: its moment is over, and its engine run is cancelled first', async () => {
    const r = await daily();
    await store.linkPlanRun(r.runId, { planId: 'p1', automationRunId: 'engine-1' });
    await store.beat(r.runId);
    await silence(r.id);
    /** @type {unknown[]} */
    const fenced = [];
    await store.reapStaleRuns({ fence: async (/** @type {any} */ run) => { fenced.push([run.automationRunId, (await runOf(r.id)).status]); } });
    assert.deepStrictEqual(fenced, [['engine-1', 'running']], 'before the row is closed');
    assert.ok(!(await store.getDueSchedules()).some((/** @type {any} */ s) => s.id === r.id), 'not due again');
    assert.ok(new Date((await itemOf(r.id)).nextRunAt) > new Date(), 'it waits for its next moment');
});

test('a one-off that was cut off is over, and a run by hand leaves its own moment standing', async () => {
    const once = /** @type {any} */ (await store.createSchedule({ userId: 'u-live', title: 'Once', prompt: 'p', nextRunAt: new Date(Date.now() - 60_000).toISOString() }));
    const runId = await store.markRunning(once.id, { due: true });
    await store.beat(runId);
    await silence(once.id);
    await store.reapStaleRuns({});
    assert.deepStrictEqual([(await itemOf(once.id)).isActive, (await itemOf(once.id)).inactiveReason], [false, 'ended']);
    const byHand = await running();
    const before = (await itemOf(byHand.id)).nextRunAt;
    await store.beat(byHand.runId);
    await silence(byHand.id);
    await store.reapStaleRuns({});
    assert.strictEqual((await itemOf(byHand.id)).nextRunAt, before);
});

test('a run that was closed says nothing about its item any more, however it ends', async () => {
    const r = await daily();
    await store.beat(r.runId);
    await silence(r.id);
    await store.reapStaleRuns({});
    const second = /** @type {string} */ (await store.markRunning(r.id, { triggerKind: 'manual' }));
    assert.ok(second, 'its owner runs it again');
    assert.strictEqual(await store.markCompleted(r.id, 'done', { runId: r.runId }), false);
    assert.strictEqual(await store.markError(r.id, new Error('late'), { runId: r.runId }), false);
    assert.deepStrictEqual([(await itemOf(r.id)).lastStatus, (await itemOf(r.id)).runCount], ['running', 0]);
    assert.strictEqual(await store.markRunning(r.id, {}), null, 'and no third run beside the second');
    assert.notStrictEqual(await store.markCompleted(r.id, 'done', { runId: second }), false);
    assert.strictEqual((await itemOf(r.id)).lastStatus, 'success');
});

test('an item says it runs as long as one of its runs is open', async () => {
    const r = await running();
    await pg.query(`INSERT INTO cowork_runs (id, schedule_id, user_id, status, trigger_kind) VALUES ('beside', $1, 'u-live', 'running', 'webhook')`, [r.id]);
    await store.markCompleted(r.id, 'done', { runId: r.runId });
    assert.strictEqual((await itemOf(r.id)).lastStatus, 'running');
    await store.markCompleted(r.id, 'done', { runId: 'beside' });
    assert.strictEqual((await itemOf(r.id)).lastStatus, 'success');
});

test('a run that says it is alive is left alone, however long it has been going on', async () => {
    const r = await running();
    await store.beat(r.runId);
    await pg.query(`UPDATE cowork_runs SET started_at = NOW() - INTERVAL '3 hours' WHERE id = $1`, [r.runId]);
    await store.reapStaleRuns({ olderThanMs: 30 * 60_000 });
    assert.strictEqual((await runOf(r.id)).status, 'running');
});

test('linking the engine run hears a stop that came before it, and that the row was closed', async () => {
    const r = await running();
    await store.requestStop(r.id);
    assert.deepStrictEqual(await store.linkPlanRun(r.runId, { planId: 'p1', automationRunId: 'engine-2' }), { ours: true, stop: true });
    await store.markError(r.id, new Error('x'), { runId: r.runId });
    assert.strictEqual((await store.linkPlanRun(r.runId, { planId: 'p1' })).ours, false);
});

// ── A cut-off run of the clock that changed nothing may start again (./coworkRunRestart.mts holds what is known) ──

const restart = require('./coworkRunRestart.mts').makeCoworkRunRestart({ db: require('../db') });
const planOf = (/** @type {string} */ id, /** @type {string} */ scheduleId) => pg.query(
    `INSERT INTO cowork_plans (id, schedule_id, automation_id, version, definition_json, permissions_json, fingerprint, approved_by)
     VALUES ($1, $2, 'a-1', 1, '{"steps":[{"id":"read","type":"ai_step"}]}', '{}', 'f', 'u-live')`, [id, scheduleId]);
/** Says yes like core/cowork/runRestart.mts does for a plan that only reads: when the store has facts and no earlier cut-off. */
const onceAMoment = async (/** @type {{ id: string }} */ run) => { const facts = await restart.restartFactsOf(run.id); return !!facts && facts.cutOffBefore === 0; };
const isDue = async (/** @type {string} */ id) => (await store.getDueSchedules()).some((/** @type {any} */ s) => s.id === id);
const cutOff = async (/** @type {{ id: string, runId: string }} */ r) => { await store.beat(r.runId); await silence(r.id); };

test('a cut-off run that may start again keeps its moment: the item is due again, once', async () => {
    const r = await daily();
    await planOf('p-again', r.id);
    await store.linkPlanRun(r.runId, { planId: 'p-again' });
    assert.deepStrictEqual(await restart.restartFactsOf(r.runId), { definition: { steps: [{ id: 'read', type: 'ai_step' }] }, cutOffBefore: 0 });
    const moment = (await itemOf(r.id)).nextRunAt;
    await cutOff(r);
    await store.reapStaleRuns({ startsAgain: onceAMoment });
    assert.deepStrictEqual([(await runOf(r.id)).status, JSON.parse((await runOf(r.id)).outcome_json).kind], ['error', 'interrupted'], 'the run itself is closed');
    assert.deepStrictEqual([(await itemOf(r.id)).nextRunAt, await isDue(r.id)], [moment, true]);

    const second = /** @type {string} */ (await store.markRunning(r.id, { due: true }));
    assert.ok(second, 'the tick starts the same moment again');
    await store.linkPlanRun(second, { planId: 'p-again' });
    assert.strictEqual((await restart.restartFactsOf(second))?.cutOffBefore, 1);
    await cutOff({ id: r.id, runId: second });
    await store.reapStaleRuns({ startsAgain: onceAMoment });
    assert.strictEqual(await isDue(r.id), false, 'a second cut-off of that moment ends it');
    assert.ok(new Date((await itemOf(r.id)).nextRunAt) > new Date());
});

test('nothing is known to say for a run without a plan, a run by hand, and a moment that is not due', async () => {
    const plain = await daily();
    assert.strictEqual(await restart.restartFactsOf(plain.runId), null, 'no plan');
    const byHand = await running();
    await planOf('p-hand', byHand.id);
    await store.linkPlanRun(byHand.runId, { planId: 'p-hand' });
    assert.strictEqual(await restart.restartFactsOf(byHand.runId), null, 'its owner started it, and its moment is ahead');
    const other = await daily();
    await planOf('p-other', plain.id);
    await store.linkPlanRun(other.runId, { planId: 'p-other' });
    assert.strictEqual(await restart.restartFactsOf(other.runId), null, 'a plan of another item');
});

test('a sweep that is told no, or whose question fails, ends the moment as before', async () => {
    for (const startsAgain of [async () => false, async () => { throw new Error('down'); }]) {
        const r = await daily();
        await cutOff(r);
        await store.reapStaleRuns({ startsAgain });
        assert.strictEqual(await isDue(r.id), false);
    }
});

test('Stop on a run whose server is gone ends the moment, whatever the run did', async () => {
    const r = await daily();
    await planOf('p-stop', r.id);
    await store.linkPlanRun(r.runId, { planId: 'p-stop' });
    await cutOff(r);
    assert.strictEqual(await store.releaseSilent(r.id), 1);
    assert.strictEqual(await isDue(r.id), false);
});
