// @typecheck
/**
 * The job that makes the steps (./coworkPlanJob.mts), with its store in memory: it ends in one of its ends whatever
 * happens, hears its owner's stop and another job taking over, ends the test that is on the go, and tells whoever follows
 * it, here or from the database alone.
 *
 * Run: cd server && node --test usecases/coworkPlanJob.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startJob, followJob, jobDone, jobViewOf, stopLocalJob, failureOf } = require('./coworkPlanJob.mts');
const { memoryJobs } = require('./coworkPlanJob.testkit');
const { briefHashOf } = require('../core/cowork/plan/planBrief.mts');
const { HttpError } = require('../core/http/errors');

// The job's own timers never keep a process alive; while these tests wait for them, this one does.
/** @type {NodeJS.Timeout} */
let alive;
before(() => { alive = setInterval(() => {}, 1000); });
after(() => clearInterval(alive));

const ITEM = { id: 's1', userId: 'u1', prompt: 'Tell me.' };
const start = (/** @type {any} */ deps, /** @type {any} */ over = {}) => startJob({ item: ITEM, kind: 'make', briefHash: briefHashOf(ITEM), work: async () => ({ summary: 'Done.' }), ...over }, deps);
const untilAborted = (/** @type {AbortSignal} */ signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted by the SDK')), { once: true }); });

test('a job that ends well keeps what the planner said', async () => {
    const deps = memoryJobs();
    const { job, started } = await start(deps);
    await jobDone(job.jobId);
    assert.deepStrictEqual([started, deps.rows.get('s1').status, deps.rows.get('s1').summary], [true, 'done', 'Done.']);
});

test('one that fails keeps the code and the sentence meant for its owner, and the steps it had stored by then', async () => {
    const deps = memoryJobs();
    const ended = /** @type {any[]} */ ([]);
    const { job } = await start(deps, {
        work: async (/** @type {any} */ h) => { h.onAttached('auto-1'); throw new HttpError(422, 'cowork_planner_empty', 'No plan could be made.'); },
        onFailed: async (/** @type {any} */ e) => { ended.push([e.automationId, e.stopped]); },
    });
    await jobDone(job.jobId);
    const row = deps.rows.get('s1');
    assert.deepStrictEqual([row.status, row.errorCode, row.errorText, row.automationId], ['failed', 'cowork_planner_empty', 'No plan could be made.', 'auto-1']);
    assert.deepStrictEqual(ended, [['auto-1', false]]);
});

test('any other error is one fixed sentence, never the error itself', () => {
    assert.deepStrictEqual(failureOf(new Error('connect ECONNREFUSED 10.0.0.7 (password=x)')), { error: 'The plan could not be made. Try again in a moment.', code: 'cowork_planner_failed' });
});

test('its owner\'s stop ends it and the test that is on the go, also when only the database says so', async () => {
    const deps = memoryJobs();
    const ended = /** @type {any[]} */ ([]);
    const { job } = await start(deps, {
        work: async (/** @type {any} */ h) => { h.onTryId('run-1'); await untilAborted(h.signal); return {}; },
        onFailed: async (/** @type {any} */ e) => { ended.push(e.stopped); },
    });
    deps.rows.get('s1').stop = true;
    await jobDone(job.jobId);
    assert.deepStrictEqual([deps.rows.get('s1').status, deps.rows.get('s1').errorCode, ended], ['stopped', 'stopped', [true]]);
    assert.deepStrictEqual(deps.cancelled, ['run-1']);
});

test('stopped in this process it does not wait for its next word', async () => {
    const deps = { ...memoryJobs(), beatEveryMs: 60_000 };
    const { job } = await start(deps, { work: async (/** @type {any} */ h) => { await untilAborted(h.signal); return {}; } });
    stopLocalJob(job.jobId);
    await jobDone(job.jobId);
    assert.strictEqual(deps.rows.get('s1').status, 'stopped');
});

test('stopped while a model call does not hear the signal, it ends at once and what the call still does stores nothing', async () => {
    const deps = { ...memoryJobs(), beatEveryMs: 60_000 };
    /** @type {(value: unknown) => void} */
    let answer = () => {};
    const deaf = new Promise((resolve) => { answer = resolve; });
    const { job } = await start(deps, { work: async () => { await deaf; return { summary: 'Too late.' }; } });
    stopLocalJob(job.jobId);
    await jobDone(job.jobId);
    assert.deepStrictEqual([deps.rows.get('s1').status, deps.rows.get('s1').errorCode], ['stopped', 'stopped']);
    answer(undefined);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(deps.rows.get('s1').status, 'stopped', 'the late answer does not turn it into done');
});

test('one that was taken over says nothing about the item any more', async () => {
    const deps = memoryJobs();
    const ended = /** @type {any[]} */ ([]);
    const { job } = await start(deps, { work: async (/** @type {any} */ h) => { await untilAborted(h.signal); return {}; }, onFailed: async () => { ended.push(1); } });
    const second = await start(deps, { briefHash: 'newer' });
    await jobDone(job.jobId);
    await jobDone(second.job.jobId);
    assert.deepStrictEqual([ended, deps.rows.get('s1').jobId, deps.rows.get('s1').status], [[], second.job.jobId, 'done']);
});

test('one that never ends is ended, and says it took too long', async () => {
    const deps = { ...memoryJobs(), maxMs: 10 };
    const { job } = await start(deps, { work: async (/** @type {any} */ h) => { await untilAborted(h.signal); return {}; } });
    await jobDone(job.jobId);
    assert.deepStrictEqual([deps.rows.get('s1').status, deps.rows.get('s1').errorCode], ['failed', 'cowork_planner_timeout']);
});

test('a job that runs on another server is followed from its state, until it ends', async () => {
    const deps = memoryJobs();
    await deps.jobs.claim({ scheduleId: 's1', jobId: 'elsewhere', kind: 'make', briefHash: 'x' });
    const told = /** @type {any[]} */ ([]);
    const following = followJob('s1', 'elsewhere', { onProgress: (p) => { told.push(p.phase); } }, deps);
    await deps.jobs.setProgress('s1', 'elsewhere', 'drafted', { round: 0, steps: [{ id: 'a', title: 'A', kind: 'fixed' }], step: null });
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    await deps.jobs.setProgress('s1', 'elsewhere', 'trying', { round: 1, steps: [{ id: 'a', title: 'A', kind: 'fixed' }], step: null });
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    await deps.jobs.finish('s1', 'elsewhere', { status: 'done' });
    assert.strictEqual((await following)?.status, 'done');
    assert.ok(told.includes('drafted') && told.includes('trying'), told.join(','));
});

test('what its owner reads: a making from other instructions than the saved ones says so; an interrupted one has its sentence', async () => {
    const deps = memoryJobs();
    const row = /** @type {any} */ (await deps.jobs.claim({ scheduleId: 's1', jobId: 'j', kind: 'make', briefHash: briefHashOf(ITEM) }));
    assert.strictEqual(jobViewOf(row, ITEM)?.stale, false);
    assert.strictEqual(jobViewOf(row, { ...ITEM, prompt: 'Tell me more.' })?.stale, true);
    const cut = jobViewOf({ ...row, status: 'failed', errorCode: 'interrupted' }, ITEM);
    assert.deepStrictEqual([cut?.phase, /restarted/.test(cut?.error ?? '')], [null, true]);
    assert.strictEqual(jobViewOf(null, ITEM), null);
});
