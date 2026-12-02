'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRenderQueue, RenderQueueFullError } = require('./queue.mts');

/** A job whose run waits until `finish()` is called. */
function gatedJob(key, owner = 'users/a/', log = []) {
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    return { job: { key, owner, run: async () => { log.push(`start ${key}`); await gate; log.push(`end ${key}`); } }, finish: () => finish() };
}

test('runs up to the concurrency, queues up to the cap with positions, refuses the rest', async () => {
    const q = createRenderQueue({ concurrency: 1, queueMax: 2, perUserMax: 0 });
    const a = gatedJob('a'); const b = gatedJob('b'); const c = gatedJob('c');
    assert.deepEqual(q.submit(a.job), { state: 'rendering', position: 0 });
    assert.deepEqual(q.submit(b.job), { state: 'queued', position: 1 });
    assert.deepEqual(q.submit(c.job), { state: 'queued', position: 2 });
    assert.throws(() => q.submit(gatedJob('d').job), (e) => e instanceof RenderQueueFullError && e.reason === 'queue_full');
    a.finish();
    await q.settled('a');
    assert.deepEqual(q.status('b'), { state: 'rendering', position: 0 });
    assert.deepEqual(q.status('c'), { state: 'queued', position: 1 });
    b.finish(); c.finish();
    await q.settled('c');
    assert.equal(q.running, 0);
    assert.equal(q.queued, 0);
    assert.equal(q.status('a'), null);
});

test('a second request for the same key joins the job instead of running it again', async () => {
    const q = createRenderQueue({ concurrency: 2, queueMax: 2, perUserMax: 0 });
    let runs = 0;
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    const job = { key: 'same', owner: 'users/a/', run: async () => { runs += 1; await gate; } };
    q.submit(job);
    assert.deepEqual(q.submit({ ...job }), { state: 'rendering', position: 0 });
    finish();
    await q.settled('same');
    assert.equal(runs, 1);
});

test('one owner may not take more than their share', () => {
    const q = createRenderQueue({ concurrency: 1, queueMax: 10, perUserMax: 2 });
    q.submit(gatedJob('a1', 'users/a/').job);
    q.submit(gatedJob('a2', 'users/a/').job);
    assert.throws(() => q.submit(gatedJob('a3', 'users/a/').job), (e) => e.reason === 'owner_cap');
    assert.deepEqual(q.submit(gatedJob('b1', 'users/b/').job), { state: 'queued', position: 2 });
});

test('a job that fails, even at once, frees its slot for the next', async () => {
    const q = createRenderQueue({ concurrency: 1, queueMax: 1, perUserMax: 0 });
    q.submit({ key: 'x', owner: 'users/a/', run: () => { throw new Error('sync'); } });
    await q.settled('x');
    assert.equal(q.running, 0);
    const log = [];
    q.submit({ key: 'y', owner: 'users/a/', run: async () => { throw new Error('async'); } });
    const z = gatedJob('z', 'users/a/', log);
    assert.equal(q.submit(z.job).state, 'queued');
    await q.settled('y');
    assert.deepEqual(log, ['start z']);
    z.finish();
    await q.settled('z');
    assert.equal(q.running, 0);
});
