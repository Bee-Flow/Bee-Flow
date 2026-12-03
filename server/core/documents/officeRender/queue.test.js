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

/** A queue whose one slot is held by a gated job; `order` records what starts afterwards and with which priority. */
function heldQueue(limits = {}) {
    const q = createRenderQueue({ concurrency: 1, queueMax: 20, perUserMax: 0, ...limits });
    const holder = gatedJob('holder', 'users/holder/');
    q.submit(holder.job);
    const order = [];
    const add = (key, owner, priority) => q.submit({ key, owner, priority, run: async ({ priority: p }) => { order.push(`${key}:${p}`); } });
    const drain = async () => { holder.finish(); for (;;) { await new Promise((resolve) => setImmediate(resolve)); if (q.running === 0 && q.queued === 0) return; } };
    return { q, add, order, drain };
}

test('a preview somebody is waiting for goes before conversions made ahead of need, oldest first within each', async () => {
    const { q, add, order, drain } = heldQueue();
    add('bg1', 'users/a/', 'background');
    add('bg2', 'users/b/', 'background');
    assert.deepEqual(add('i1', 'users/c/', 'interactive'), { state: 'queued', position: 1 });
    assert.deepEqual(q.status('bg1'), { state: 'queued', position: 2 });
    add('i2', 'users/d/');
    await drain();
    assert.deepEqual(order, ['i1:interactive', 'i2:interactive', 'bg1:background', 'bg2:background']);
});

test('people waiting take turns: one person\'s three files do not sit in front of the others\' first file', async () => {
    const { q, add, order, drain } = heldQueue();
    add('a1', 'users/a/', 'interactive');
    add('a2', 'users/a/', 'interactive');
    add('a3', 'users/a/', 'interactive');
    add('b1', 'users/b/', 'interactive');
    add('c1', 'users/c/', 'interactive');
    assert.deepEqual([q.status('b1'), q.status('c1'), q.status('a3')], [
        { state: 'queued', position: 2 }, { state: 'queued', position: 3 }, { state: 'queued', position: 5 },
    ]);
    await drain();
    assert.deepEqual(order.map((o) => o.split(':')[0]), ['a1', 'b1', 'c1', 'a2', 'a3']);
});

test('a conversion made ahead of need that somebody starts waiting for is promoted, and runs as interactive', async () => {
    const { q, add, order, drain } = heldQueue();
    add('bg1', 'users/a/', 'background');
    add('bg2', 'users/b/', 'background');
    add('i1', 'users/c/', 'interactive');
    assert.deepEqual(add('bg2', 'users/b/', 'interactive'), { state: 'queued', position: 2 });
    assert.equal(q.queued, 3, 'joined, not added twice');
    assert.deepEqual(add('bg1', 'users/a/', 'background'), { state: 'queued', position: 3 }, 'asking again ahead of need changes nothing');
    await drain();
    assert.deepEqual(order, ['i1:interactive', 'bg2:interactive', 'bg1:background']);
});

test('a full queue: a waiting person takes the place of the newest background job, which is dropped and settles', async () => {
    const { q, add, order, drain } = heldQueue({ queueMax: 2 });
    add('bg1', 'users/a/', 'background');
    add('bg2', 'users/a/', 'background');
    assert.deepEqual(add('i1', 'users/b/', 'interactive'), { state: 'queued', position: 1 });
    assert.equal(q.status('bg2'), null);
    await q.settled('bg2');
    assert.throws(() => add('bg3', 'users/c/', 'background'), (e) => e.reason === 'queue_full');
    add('i2', 'users/c/', 'interactive');
    assert.throws(() => add('i3', 'users/d/', 'interactive'), (e) => e.reason === 'queue_full');
    await drain();
    assert.deepEqual(order, ['i1:interactive', 'i2:interactive']);
});

test('an owner at their share may still ask for a preview they wait for: their own newest background job makes room', () => {
    const { q, add } = heldQueue({ perUserMax: 2 });
    add('a1', 'users/a/', 'background');
    add('a2', 'users/a/', 'background');
    assert.throws(() => add('a3', 'users/a/', 'background'), (e) => e.reason === 'owner_cap');
    assert.deepEqual(add('a4', 'users/a/', 'interactive'), { state: 'queued', position: 1 });
    assert.equal(q.status('a2'), null);
    add('a5', 'users/a/', 'interactive');
    assert.equal(q.status('a1'), null);
    assert.throws(() => add('a6', 'users/a/', 'interactive'), (e) => e.reason === 'owner_cap', 'only interactive work left: the share holds');
});

test('the concurrency may follow a number read later (the converter\'s own slots)', async () => {
    let slots = 1;
    const q = createRenderQueue({ concurrency: () => slots, queueMax: 5, perUserMax: 0 });
    const a = gatedJob('a'); const b = gatedJob('b'); const c = gatedJob('c');
    q.submit(a.job);
    assert.equal(q.submit(b.job).state, 'queued');
    slots = 3;
    assert.equal(q.submit(c.job).state, 'rendering');
    a.finish(); b.finish(); c.finish();
    await Promise.all([q.settled('a'), q.settled('b'), q.settled('c')]);
});
