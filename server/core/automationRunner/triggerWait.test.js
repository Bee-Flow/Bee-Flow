'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: turn } = require('node:timers/promises');
const { TriggerWaitQueue } = require('./triggerWait.mts');

const options = { waitMs: 60_000, pollMs: 30_000 };

test('500 independent starts on one workflow use a single poller and wake in arrival order', async () => {
    const queue = new TriggerWaitQueue();
    let free = false;
    let calls = 0;
    const entered = [];
    const starts = Array.from({ length: 500 }, (_, id) => queue.acquire('hot', async () => {
        calls++;
        if (!free) return false;
        free = false;
        entered.push(id);
        return true;
    }, options));
    await turn();
    assert.equal(calls, 1);
    assert.equal(await queue.acquire('other', async () => true, options), true);
    for (const [id, start] of starts.entries()) {
        free = true;
        queue.released('hot');
        assert.equal(await start, true);
        assert.equal(entered[id], id);
    }
    assert.ok(calls <= 1000);
});

test('a release during a failed database attempt is remembered without polling again later', async () => {
    const queue = new TriggerWaitQueue();
    let tries = 0;
    const answer = await queue.acquire('id', async () => {
        if (++tries === 1) { queue.released('id'); return false; }
        return true;
    }, options);
    assert.equal(answer, true);
    assert.equal(tries, 2);
});

test('a cancelled middle entry disappears, and failures pass the turn to the next', async () => {
    const queue = new TriggerWaitQueue();
    const blocker = Promise.withResolvers();
    const first = queue.acquire('id', () => blocker.promise, options);
    const controller = new AbortController();
    const second = queue.acquire('id', async () => assert.fail('cancelled waiter ran'), { ...options, signal: controller.signal });
    const third = queue.acquire('id', async () => true, options);
    controller.abort();
    assert.equal(await second, 'cancelled');
    blocker.reject(new Error('db unavailable'));
    await assert.rejects(first, /db unavailable/);
    assert.equal(await third, true);
});

test('a timeout does not queue a new acquisition once the head finishes', async () => {
    const queue = new TriggerWaitQueue();
    const blocker = Promise.withResolvers();
    const head = queue.acquire('id', () => blocker.promise, options);
    const timer = setTimeout(() => blocker.resolve(true), 5000);
    try {
        assert.equal(await queue.acquire('id', async () => assert.fail('expired waiter ran'), { ...options, waitMs: 10 }), false);
    } finally {
        clearTimeout(timer);
        blocker.resolve(true);
        assert.equal(await head, true);
    }
});

test('only a successful claim survives an abort during acquisition', async () => {
    for (const result of [true, false]) {
        const queue = new TriggerWaitQueue();
        const controller = new AbortController();
        const answer = await queue.acquire('id', async () => { controller.abort(); return result; }, { ...options, signal: controller.signal });
        assert.equal(answer, result ? true : 'cancelled');
    }
});

test('a later local arrival may have the earliest place across replicas and can get in first', async () => {
    const { CapacityQueue } = require('./triggerWait.mts');
    const queue = new CapacityQueue();
    const cancelled = new AbortController();
    const pending = queue.acquire('id', async () => false, { pollMs: 30_000, signal: cancelled.signal });
    await turn();
    assert.equal(await queue.acquire('id', async () => true, options), true);
    cancelled.abort();
    assert.equal(await pending, 'cancelled');
    let ready = false;
    const wake = queue.acquire('id', async () => ready, options);
    await turn();
    ready = true;
    queue.released('id');
    assert.equal(await wake, true);
});
