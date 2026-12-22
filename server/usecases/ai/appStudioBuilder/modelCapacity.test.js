'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { streamWithRetry } = require('./modelStream');
const { modelBusy, teamSchedule } = require('./modelCapacity.mts');

const busy = () => { throw Object.assign(new Error('Busy'), { status: 429 }); };

test('only an actual provider limit, including an adapter error without a numeric status, reduces concurrency', () => {
    assert.ok(modelBusy(new Error('Subscription API error 429: busy')));
    assert.ok(modelBusy({ statusCode: 429 }));
    assert.ok(!modelBusy({ status: 403, message: 'API error 429' }));
    assert.ok(!modelBusy(new Error('Field 429 is missing')));
    assert.ok(!modelBusy(new Error('Timeout')));
});

test('a busy provider queues attempts behind work already running and other providers and runs stay independent', async () => {
    const { signal } = new AbortController();
    const schedule = teamSchedule(signal, 'a');
    const gate = Promise.withResolvers();
    const order = [];
    const first = schedule(() => gate.promise);
    await assert.rejects(schedule(busy), /Busy/);
    const next = teamSchedule(signal, 'a')(async () => {
        order.push('second');
        await Promise.resolve();
        order.push('finished');
    });
    const last = schedule(async () => { order.push('third'); });
    await teamSchedule(signal, 'b')(async () => { order.push('other provider'); });
    await teamSchedule(new AbortController().signal, 'a')(async () => { order.push('other run'); });
    assert.deepEqual(order, ['other provider', 'other run']);
    gate.resolve();
    await Promise.all([first, next, last]);
    assert.deepEqual(order.slice(2), ['second', 'finished', 'third']);
});

test('four concurrent calls and two refusals keep two slots, resume in order and notify only waiting rows', async () => {
    const { signal } = new AbortController();
    const activity = [];
    const schedule = id => teamSchedule(signal, 'a', queued => activity.push([id, queued]));
    const done = Array.from({ length: 4 }, () => Promise.withResolvers());
    const running = [schedule(0)(() => done[0].promise), schedule(1)(() => done[1].promise)];
    // Both calls must be in flight before the provider rejects either one.
    const respond = Promise.withResolvers();
    const reject = () => respond.promise.then(busy);
    const denied = [assert.rejects(schedule(2)(reject)), assert.rejects(schedule(3)(reject))];
    respond.resolve();
    await Promise.all(denied);
    const pending = [schedule(2)(() => done[2].promise), schedule(3)(() => done[3].promise)];
    assert.deepEqual(activity, [[2, true], [3, true]]);
    done[1].resolve();
    await running[1];
    assert.deepEqual(activity, [[2, true], [3, true], [2, false]]);
    done[0].resolve();
    await running[0];
    assert.deepEqual(activity.at(-1), [3, false]);
    done[2].resolve();
    done[3].resolve();
    await Promise.all(pending);
});

test('cancellation releases all waiting requests without invoking them', async () => {
    const controller = new AbortController();
    const schedule = teamSchedule(controller.signal, 'a');
    const gate = Promise.withResolvers();
    const running = schedule(() => gate.promise);
    await assert.rejects(schedule(busy));
    let started = 0;
    const work = async () => { started++; };
    const notices = [];
    const wait = [schedule(work), teamSchedule(controller.signal, 'a', queued => notices.push(queued))(work)];
    controller.abort();
    await Promise.all([...wait, schedule(work)].map(p => assert.rejects(p, { name: 'AbortError' })));
    gate.resolve();
    await running;
    assert.equal(started, 0);
    assert.deepEqual(notices, [true, false]);
});

test('a streamed 429 participates in the same gate, without repeating a partial answer', async () => {
    const { signal } = new AbortController();
    const scheduleAttempt = teamSchedule(signal, 'mock');
    let calls = 0;
    const adapter = { stream: async (_key, _url, _id, _messages, _options, send) => {
        calls++;
        send('error', { status: 429, message: 'Busy' });
    } };
    const run = () => streamWithRetry(adapter, {}, 'fixture', [], {}, { signal, send: () => {}, retries: 0, scheduleAttempt });
    await assert.rejects(run(), modelBusy);
    const gate = Promise.withResolvers();
    const pending = scheduleAttempt(() => gate.promise);
    const check = assert.rejects(run(), modelBusy);
    assert.equal(calls, 1);
    gate.resolve();
    await Promise.all([pending, check]);
    assert.equal(calls, 2);
    const partial = { stream: async (_key, _url, _id, _messages, _options, send) => {
        calls++;
        send('text', { text: 'Started' });
        busy();
    } };
    await assert.rejects(streamWithRetry(partial, {}, 'fixture', [], {}, { signal, send: () => {}, scheduleAttempt }), modelBusy);
    assert.equal(calls, 3);
});
