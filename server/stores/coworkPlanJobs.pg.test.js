// @typecheck
/**
 * Making the steps of an item as a job, on the store's own schema and SQL (PGlite behind db.js; ./coworkPlanJobs.mts):
 * one job at a time, taken over only when it is silent or makes steps from other instructions, closed by whoever reads
 * a silent one, and a job that is not the running one any more changes nothing of the item.
 *
 * Run: cd server && node --test stores/coworkPlanJobs.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { coworkStoreOnPglite } = require('./coworkStore.testkit');

const { pg, store } = coworkStoreOnPglite();
const { makeCoworkPlanJobs } = require('./coworkPlanJobs.mts');
const { makeCoworkPlanTries } = require('./coworkPlanTries.mts');
const { briefHashOf } = require('../core/cowork/plan/planBrief.mts');

const ready = () => store.initDB();
const jobs = makeCoworkPlanJobs({ ready });
const tries = makeCoworkPlanTries({ ready });

const USER = 'u-jobs';
async function newItem(setup = /** @type {any} */ (null)) {
    const created = await store.createSchedule({ userId: USER, title: 'Supplier radar', prompt: 'Tell me.', nextRunAt: new Date(Date.now() + 86_400_000).toISOString(), initialSetup: setup });
    return /** @type {{ id: string }} */ (created);
}
const claim = (/** @type {string} */ id, /** @type {string} */ jobId, briefHash = 'h1') => jobs.claim({ scheduleId: id, jobId, kind: 'make', briefHash });
const silence = (/** @type {string} */ id) => pg.query(`UPDATE cowork_plan_jobs SET heartbeat_at = NOW() - INTERVAL '10 minutes' WHERE schedule_id = $1`, [id]);

test('of two starts one gets the job; the other reads the one that runs', async () => {
    const item = await newItem();
    assert.strictEqual((await claim(item.id, 'j1'))?.jobId, 'j1');
    assert.strictEqual(await claim(item.id, 'j2'), null);
    assert.strictEqual((await jobs.getJob(item.id))?.jobId, 'j1');
    assert.strictEqual(await jobs.finish(item.id, 'j1', { status: 'done', summary: 'It tells you.' }), true);
    assert.strictEqual((await claim(item.id, 'j3'))?.status, 'running', 'a job that ended makes room for the next');
});

test('a making from other instructions takes over; the one it took over changes nothing of the item any more', async () => {
    const item = await newItem();
    await claim(item.id, 'old', 'h-old');
    assert.strictEqual((await claim(item.id, 'new', 'h-new'))?.jobId, 'new');
    assert.deepStrictEqual(await jobs.beat(item.id, 'old'), { ours: false, stop: false });
    assert.strictEqual(await jobs.finish(item.id, 'old', { status: 'done' }), false);
    assert.strictEqual(await store.attachPlanAutomation(item.id, 'auto-old', { onlyIfNone: true, jobId: 'old' }), false, 'its steps are not named');
    await tries.setPlanTry(item.id, /** @type {any} */ ({ automationId: 'auto-old', fingerprint: 'f', tryId: null, status: 'passed', required: true, summary: null, problems: [], rounds: 1, at: '' }), { jobId: 'old' });
    assert.strictEqual(await tries.getPlanTry(item.id), null, 'nor is its test kept');
    assert.strictEqual(await store.attachPlanAutomation(item.id, 'auto-new', { onlyIfNone: true, jobId: 'new', briefHash: 'h-new' }), true);
    assert.strictEqual((await store.getSchedule(item.id))?.planBriefHash, 'h-new');
});

test('a change that is worked out is never taken over by a making', async () => {
    const item = await newItem();
    await jobs.claim({ scheduleId: item.id, jobId: 'c1', kind: 'change', briefHash: null });
    assert.strictEqual(await claim(item.id, 'm1', 'h-any'), null);
});

test('a job whose server stopped is closed as interrupted by the next read, and the task that waits for its steps says so', async () => {
    const item = await newItem({ state: 'wanted', json: '{"since":"2026-12-01T09:00:00.000Z","askFirst":true}' });
    await claim(item.id, 'j1');
    await silence(item.id);
    const job = await jobs.getJob(item.id);
    assert.deepStrictEqual([job?.status, job?.errorCode], ['failed', 'interrupted']);
    const setup = (await store.getSchedule(item.id))?.setup;
    assert.deepStrictEqual([setup?.steps, setup?.cause, setup?.askFirst], ['failed', 'interrupted', true], 'what its owner chose stays');
});

test('the sweep closes silent jobs of every item, and leaves one that says it is alive', async () => {
    const [silent, alive] = [await newItem(), await newItem()];
    await claim(silent.id, 'j1');
    await claim(alive.id, 'j2');
    await silence(silent.id);
    await jobs.closeSilent();
    const byItem = await jobs.jobsOf(USER);
    assert.deepStrictEqual([byItem[silent.id].status, byItem[alive.id].status], ['failed', 'running']);
});

test('a silent job makes room for a new start at once', async () => {
    const item = await newItem();
    await claim(item.id, 'j1');
    await silence(item.id);
    assert.strictEqual((await claim(item.id, 'j2'))?.jobId, 'j2');
});

test('its owner\'s stop reaches it on its next word, and where it is stays readable', async () => {
    const item = await newItem();
    await claim(item.id, 'j1');
    const steps = [{ id: 'a', title: 'Get the mail', kind: 'fixed' }];
    await jobs.setProgress(item.id, 'j1', 'drafted', { round: 1, steps, step: null });
    await jobs.note(item.id, 'j1', { tryId: 'run-1' });
    assert.strictEqual((await jobs.requestStop(item.id))?.jobId, 'j1');
    assert.deepStrictEqual(await jobs.beat(item.id, 'j1'), { ours: true, stop: true });
    const job = await jobs.getJob(item.id);
    assert.deepStrictEqual([job?.phase, job?.progress.steps, job?.tryId], ['drafted', steps, 'run-1']);
    await jobs.finish(item.id, 'j1', { status: 'stopped', errorCode: 'stopped' });
    assert.strictEqual(await jobs.requestStop(item.id), null, 'nothing runs any more');
});

test('steps are named together with what they were made from and that their test is still to come', async () => {
    const item = await newItem();
    await claim(item.id, 'j1');
    const tryRecord = { automationId: 'auto-1', fingerprint: 'f', tryId: null, status: 'running', required: true, summary: null, problems: [], rounds: 0, at: new Date().toISOString() };
    await store.attachPlanAutomation(item.id, 'auto-1', { onlyIfNone: true, jobId: 'j1', briefHash: briefHashOf({ prompt: 'Tell me.' }), tryRecord });
    assert.deepStrictEqual([(await tries.getPlanTry(item.id))?.status, (await tries.getPlanTry(item.id))?.required], ['running', true]);
    assert.strictEqual(await tries.closePlanTry(item.id, null, { status: 'untried', summary: null, problems: ['The test did not finish.'] }), true);
    assert.strictEqual(await tries.closePlanTry(item.id, null, { status: 'passed', summary: null, problems: [] }), false, 'closed once');
});

test('an approval keeps what the steps were made from; a change its owner asked for also writes it into the instructions', async () => {
    const item = await newItem();
    await store.attachPlanAutomation(item.id, 'auto-1', { briefHash: 'h1' });
    const approve = (/** @type {object} */ over) => store.approvePlan({ scheduleId: item.id, automationId: 'auto-1', definition: {}, permissions: {}, fingerprint: 'f', approvedBy: USER, ...over });
    assert.strictEqual((await approve({})).briefHash, 'h1');
    await approve({ briefHash: 'h2', brief: 'Tell me.\n\nSix lines.' });
    const now = await store.getSchedule(item.id);
    assert.deepStrictEqual([now?.prompt, now?.planBriefHash], ['Tell me.\n\nSix lines.', 'h2']);
    await store.attachPlanAutomation(item.id, 'auto-2');
    assert.strictEqual((await store.getSchedule(item.id))?.planBriefHash, null, 'one named by hand says nothing about what it was made from');
});

test('steps a person approved after a failed run leave that failure behind; an automatic fix does not', async () => {
    const item = await newItem();
    const status = async () => (await store.getSchedule(item.id))?.lastStatus;
    const approve = (/** @type {string} */ approvedBy) => store.approvePlan({ scheduleId: item.id, automationId: 'auto-1', definition: {}, permissions: {}, fingerprint: 'f', approvedBy });
    await store.updateSchedule(item.id, { lastStatus: 'error' });
    await approve('cowork:auto_fix');
    assert.strictEqual(await status(), 'error');
    await approve(USER);
    assert.strictEqual(await status(), 'pending');
});
