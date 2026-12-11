/**
 * The jobs of Investigate steps (./investigateJobs.mts), on a fake clock: the outcome, the limit, a job nobody polls,
 * who may read a job, and how long a finished one stays.
 *
 * Run: cd server && node --test usecases/ai/appStudioInvestigate/investigateJobs.test.js
 */

'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startJob, jobFor, listedJobs, clearJobs, ABANDON_MS, FINISHED_TTL_MS } = require('./investigateJobs.mts');

afterEach(() => clearJobs());

/** A clock that only moves when the test says so; due timers fire in order. */
function fakeClock() {
    let now = 1_000;
    const timers = [];
    return {
        now: () => now,
        setTimer(fn, ms) { const h = { at: now + ms, fn, live: true }; timers.push(h); return h; },
        clearTimer(h) { if (h) h.live = false; },
        advance(ms) {
            const end = now + ms;
            for (;;) {
                const due = timers.filter((h) => h.live && h.at <= end).sort((a, b) => a.at - b.at)[0];
                if (!due) break;
                now = due.at;
                due.live = false;
                due.fn();
            }
            now = end;
        },
    };
}

const OWNER = { appId: 'app-1', actionId: 'act-1', viewerId: 'v-1' };
/** The job starts its work on the next tick. */
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Work that ends when the test says so, or rejects when its signal aborts. */
function heldWork() {
    const held = { signal: null, finish: () => {} };
    held.work = (signal) => new Promise((resolve, reject) => {
        held.signal = signal;
        held.finish = resolve;
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    return held;
}

const spec = (held, over = {}) => ({
    ...OWNER, limitMs: 60_000, followed: true, work: held.work,
    cutShort: (why) => ({ ok: false, code: `cut_${why}` }),
    failed: (e) => ({ ok: false, code: 'failed', error: e.message }),
    ...over,
});

test('polling: running until the work is done, then its outcome', async () => {
    const clock = fakeClock();
    const held = heldWork();
    const job = startJob(spec(held), clock);
    assert.equal(jobFor(job.id, OWNER, clock).state, 'running');
    await tick();
    held.finish({ ok: true, result: { text: 'done' } });
    assert.deepEqual(await job.done, { ok: true, result: { text: 'done' } });
    const read = jobFor(job.id, OWNER, clock);
    assert.deepEqual([read.state, read.outcome.result.text], ['done', 'done']);
});

test('the limit: the work is aborted and the job fails with the cut-short outcome', async () => {
    const clock = fakeClock();
    const held = heldWork();
    const job = startJob(spec(held, { limitMs: 30_000 }), clock);
    assert.equal(job.deadlineAt, 1_000 + 30_000);
    await tick();
    clock.advance(10_000);
    jobFor(job.id, OWNER, clock);
    clock.advance(20_000);
    assert.deepEqual(await job.done, { ok: false, code: 'cut_limit' });
    assert.equal(held.signal.aborted, true);
});

test('a followed job nobody polls any more is abandoned; polls keep it alive', async () => {
    const clock = fakeClock();
    const kept = heldWork();
    const keptJob = startJob(spec(kept, { limitMs: 0 }), clock);
    for (let t = 0; t < ABANDON_MS * 2; t += 10_000) {
        clock.advance(10_000);
        jobFor(keptJob.id, OWNER, clock);
    }
    assert.equal(keptJob.state, 'running');
    await tick();
    const left = heldWork();
    const leftJob = startJob(spec(left, { limitMs: 0 }), clock);
    await tick();
    clock.advance(ABANDON_MS + 30_000);
    assert.deepEqual(await leftJob.done, { ok: false, code: 'cut_abandoned' });
    assert.equal(left.signal.aborted, true);
    kept.finish({ ok: true });
    await keptJob.done;
});

test('only the person who started it reads a job, under its own app and action', () => {
    const clock = fakeClock();
    const job = startJob(spec(heldWork()), clock);
    assert.equal(jobFor(job.id, { ...OWNER, viewerId: 'v-2' }, clock), null);
    assert.equal(jobFor(job.id, { ...OWNER, appId: 'app-2' }, clock), null);
    assert.equal(jobFor(job.id, { ...OWNER, actionId: 'act-2' }, clock), null);
    assert.equal(jobFor('nope', OWNER, clock), null);
    assert.ok(jobFor(job.id, OWNER, clock));
});

test('work that throws gives the failed outcome; an awaited job is not listed', async () => {
    const clock = fakeClock();
    const job = startJob(spec({ work: async () => { throw new Error('boom'); } }, { followed: false }), clock);
    assert.deepEqual(await job.done, { ok: false, code: 'failed', error: 'boom' });
    assert.equal(listedJobs(), 0);
});

test('a finished job stays readable for its TTL, then it is gone', async () => {
    const clock = fakeClock();
    const job = startJob(spec({ work: async () => ({ ok: true }) }), clock);
    await job.done;
    clock.advance(FINISHED_TTL_MS - 1);
    assert.ok(jobFor(job.id, OWNER, clock));
    clock.advance(2);
    assert.equal(jobFor(job.id, OWNER, clock), null);
});
