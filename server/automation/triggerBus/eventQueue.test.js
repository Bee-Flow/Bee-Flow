'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { createEventQueue } = require('./eventQueue.mts');

function job(n, expired = false) {
    const id = String(n);
    return { source: { id, userId: id }, lease: { id }, expired };
}

function harness(pending, overrides = {}) {
    const claimed = [], started = [], done = [], problems = [], warnings = [];
    const queue = createEventQueue({
        capacity: 6, enabled: async () => true,
        claim: async count => { claimed.push(count); return pending.splice(0, count); },
        finish: async (lease, how) => { done.push([lease.id, how]); return true; },
        start: async work => { started.push(work.source.id); return 'started'; },
        problem: async (source, status) => problems.push([source.id, status]),
        warn: phase => warnings.push(phase),
        ...overrides,
    });
    return { queue, claimed, started, done, problems, warnings };
}

test('500 sources, simultaneous wakeups and a slow customer never exceed available execution slots', async () => {
    const pending = Array.from({ length: 500 }, (_, n) => job(n));
    const first = Promise.withResolvers();
    const rest = Promise.withResolvers();
    let active = 0, peak = 0;
    const visited = new Set();
    const { queue, claimed, warnings } = harness(pending, {
        async start({ source }) {
            active++;
            peak = Math.max(peak, active);
            visited.add(source.id);
            await (source.id === '0' ? first : rest).promise;
            active--;
            return 'started';
        },
    });
    await Promise.all(Array.from({ length: 40 }, () => queue.wake()));
    assert.equal(queue.active(), 6);
    assert.deepEqual(claimed, [6]);
    rest.resolve();
    await nextTurn();
    assert.equal(queue.active(), 1, 'an occupied slot must leave the other five usable');
    assert.equal(visited.size, 500);
    assert.equal(peak, 6);
    assert.ok(claimed.every(n => n > 0 && n <= 6));
    first.resolve();
    await nextTurn();
    assert.equal(queue.active(), 0);
    assert.deepEqual(warnings, []);
});

test('a shutdown during a claim returns all leases and later wakes do nothing', async () => {
    const claimed = Promise.withResolvers();
    const begun = Promise.withResolvers();
    const { queue, started, done } = harness([], { claim: async () => { begun.resolve(); return claimed.promise; } });
    const wake = queue.wake();
    await begun.promise;
    const stopping = queue.stop();
    claimed.resolve([job(1), job(2)]);
    await Promise.all([wake, stopping]);
    await queue.wake();
    assert.deepEqual(done, [['1', 'release'], ['2', 'release']]);
    assert.deepEqual(started, []);
});

test('stopping returns work before admission and does not pick up a following batch', async () => {
    const ready = Promise.withResolvers();
    const pending = [job(1), job(2)];
    const { queue, done } = harness(pending, { capacity: 1, start: async () => ready.promise });
    await queue.wake();
    await queue.stop();
    assert.deepEqual(done, [['1', 'release']]);
    assert.equal(queue.active(), 1);
    ready.resolve('started');
    await nextTurn();
    assert.equal(queue.active(), 0);
    assert.equal(pending.length, 1);
});

test('a disabled module or a transient claim failure cannot lose work or poison the next pass', async () => {
    let enabled = false, attempts = 0;
    const { queue, started, warnings } = harness([], {
        enabled: async () => enabled,
        claim: async () => {
            if (++attempts === 1) throw new Error('temporary database problem');
            return attempts === 2 ? [job(1)] : [];
        },
    });
    await queue.wake();
    assert.equal(attempts, 0);
    enabled = true;
    await queue.wake();
    await queue.wake();
    await nextTurn();
    assert.deepEqual(started, ['1']);
    assert.deepEqual(warnings, ['claim']);
});

test('inactive owners, revoked grants and expired events cannot run; only unconsumed, transient failures retry', async () => {
    const jobs = [job(0, true), job(1), job(2), job(3), job(4), job(5)];
    const errors = ['expired', 'automation_owner_inactive', 'automation_event_unavailable', 'automation_owner_unavailable', 'already admitted'];
    const { queue, problems, warnings } = harness(jobs, {
        async start({ source }) {
            if (source.id === '5') return 'retired';
            throw Object.assign(new Error(), { code: errors[source.id] });
        },
        finish: async (lease, how) => {
            if (lease.id === '4') return false; // Admission was committed but the response was lost.
            if (how !== (lease.id === '3' ? 'retry' : 'discard')) throw new Error('wrong handling');
            return true;
        },
    });
    await queue.wake();
    await nextTurn();
    assert.deepEqual(problems.sort(), [['0', 'expired'], ['1', 'denied'], ['2', 'denied'], ['3', 'deferred']]);
    assert.deepEqual(warnings, []);
});
