'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withBusyRetry } = require('./busyRetry.mts');

const busyError = Object.assign(new Error('Our servers are currently overloaded. Please try again later.'), { code: 'server_is_overloaded' });
const busyInfo = (err) => (err === busyError ? { status: null, retryAfterMs: 7000 } : null);

function setup(failures, extra = {}) {
    const waits = [];
    let calls = 0;
    const attempt = async () => {
        calls += 1;
        if (calls <= failures) throw busyError;
        return 'answer';
    };
    const deps = { busyInfo, wait: async (ms) => { waits.push(ms); }, retries: 3, maxWaitMs: 20000, streamed: () => false, ...extra };
    return { attempt, deps, waits, calls: () => calls };
}

test('a busy provider is tried again after the wait it asked for, and the answer comes through', async () => {
    const s = setup(2);
    assert.equal(await withBusyRetry(s.attempt, s.deps), 'answer');
    assert.equal(s.calls(), 3);
    assert.deepEqual(s.waits, [7000, 7000]);
});

test('it gives up after the configured number of tries, with the provider error', async () => {
    const s = setup(10);
    await assert.rejects(() => withBusyRetry(s.attempt, s.deps), /overloaded/);
    assert.equal(s.calls(), 4);
});

test('the wait is capped, and grows when the provider names none', async () => {
    const capped = setup(1, { maxWaitMs: 1000 });
    await withBusyRetry(capped.attempt, capped.deps);
    assert.deepEqual(capped.waits, [1000]);
    const unnamed = setup(2, { busyInfo: (err) => (err === busyError ? { status: 503, retryAfterMs: null } : null) });
    await withBusyRetry(unnamed.attempt, unnamed.deps);
    assert.deepEqual(unnamed.waits, [2000, 4000]);
});

test('no second attempt once something was streamed, when the person left, for another error, or with retries off', async () => {
    const streamed = setup(1, { streamed: () => true });
    await assert.rejects(() => withBusyRetry(streamed.attempt, streamed.deps));
    assert.equal(streamed.calls(), 1);
    const gone = setup(1, { gone: () => true });
    await assert.rejects(() => withBusyRetry(gone.attempt, gone.deps));
    assert.equal(gone.calls(), 1);
    const off = setup(1, { retries: 0 });
    await assert.rejects(() => withBusyRetry(off.attempt, off.deps));
    assert.equal(off.calls(), 1);
    let other = 0;
    await assert.rejects(() => withBusyRetry(async () => { other += 1; throw new Error('bad request'); }, setup(0).deps), /bad request/);
    assert.equal(other, 1);
});

const lostError = Object.assign(new Error('Connection error.'), { name: 'APIConnectionError' });

test('a connection that dropped before anything streamed is tried once more, after a short wait', async () => {
    const waits = [];
    let calls = 0;
    const attempt = async () => { calls += 1; if (calls === 1) throw lostError; return 'answer'; };
    assert.equal(await withBusyRetry(attempt, { busyInfo: () => null, wait: async (ms) => { waits.push(ms); }, streamed: () => false }), 'answer');
    assert.equal(calls, 2);
    assert.equal(waits.length, 1);
});

test('a connection that drops again, or after text streamed, or with connection retries off, ends the round', async () => {
    let calls = 0;
    const always = async () => { calls += 1; throw lostError; };
    const base = { busyInfo: () => null, wait: async () => {}, streamed: () => false };
    await assert.rejects(() => withBusyRetry(always, base), /Connection error/);
    assert.equal(calls, 2, 'one retry only');
    calls = 0;
    await assert.rejects(() => withBusyRetry(always, { ...base, streamed: () => true }));
    assert.equal(calls, 1);
    calls = 0;
    await assert.rejects(() => withBusyRetry(always, { ...base, connectionRetries: 0 }));
    assert.equal(calls, 1);
});

test('what counts as a dropped connection', () => {
    const { isConnectionLost } = require('./busyRetry.mts');
    assert.equal(isConnectionLost(lostError), true);
    assert.equal(isConnectionLost(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })), true);
    assert.equal(isConnectionLost(new Error('Connection error.')), true);
    assert.equal(isConnectionLost(Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' })), false);
    assert.equal(isConnectionLost(new Error('bad request')), false);
    assert.equal(isConnectionLost(null), false);
});
