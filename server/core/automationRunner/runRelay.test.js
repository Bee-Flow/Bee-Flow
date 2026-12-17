// @typecheck strict
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomBytes } = require('node:crypto');
const { startRunRelay } = require('./runRelay.mts');
const bus = require('../runEventBus');

const secret = randomBytes(32).toString('hex');
const step = {
    type: 'step.started', runId: 'run-id', userId: 'owner', startedByUserId: 'starter',
    stepId: 'prepare', automationId: 'workflow', at: new Date().toISOString(),
};
const tick = () => new Promise(resolve => setImmediate(resolve));

/** Fake only the Redis network. Use the real cipher, relay and event routing. */
function network() {
    /** @type {Array<[string, string]>} */
    const sent = [];
    const subscriber = Object.assign(new EventEmitter(), {
        connect: async () => { subscriber.emit('ready'); },
        subscriptions: 0,
        subscribe: async () => { subscriber.subscriptions++; },
        disconnect: () => { subscriber.emit('close'); },
    });
    const publisher = Object.assign(new EventEmitter(), {
        status: 'ready',
        duplicate: () => subscriber,
        publish: async (/** @type {string} */ channel, /** @type {string} */ value) => {
            sent.push([channel, value]);
            return 1;
        },
    });
    const redis = /** @type {import('ioredis').Redis} */ (/** @type {unknown} */ (publisher));
    return { redis, publisher, subscriber, sent };
}

test('a second process delivers only to the owner and starter, without triggering internal effects', async t => {
    const a = network(), b = network();
    const sender = startRunRelay(a.redis, secret, () => assert.fail('self echo'), () => {});
    bus.startRunRelay(b.redis, secret);
    t.after(() => { sender.close(); bus.stopRunRelay(); });
    const { owner, starter, observer, internal, followUp } = {
        owner: t.mock.fn(), starter: t.mock.fn(), observer: t.mock.fn(), internal: t.mock.fn(), followUp: t.mock.fn(),
    };
    t.after(bus.onUserRunEvent('owner', owner));
    t.after(bus.onUserRunEvent('starter', starter));
    t.after(bus.onUserRunEvent('observer', observer));
    t.after(bus.onAny(internal));
    t.after(bus.onRunEvent('run.failed', followUp));
    await tick();
    const failed = { ...step, type: 'run.failed', status: 'error', errorClass: 'invalid', rootRunId: 'root' };
    const payload = { ...failed, error: 'sensitive', output: 'private', summary: 'private', input: 'private' };
    sender.publish(payload);
    assert.equal(a.sent.length, 1);
    const [channel, frame] = a.sent[0];
    assert.doesNotMatch(channel + frame, /sensitive|private|owner|workflow|starter|run-id/);
    a.subscriber.emit('message', channel, frame);
    b.subscriber.emit('message', channel, frame);
    b.subscriber.emit('message', channel, frame);
    assert.deepEqual(owner.mock.calls.map(c => c.arguments[0]), [failed]);
    assert.deepEqual(starter.mock.calls.map(c => c.arguments[0]), [failed]);
    assert.equal(observer.mock.callCount(), 0);
    assert.equal(internal.mock.callCount(), 0);
    assert.equal(followUp.mock.callCount(), 0);
    assert.equal(b.sent.length, 0, 'a received event is never republished');
    bus.emitRunEvent('step.started', { ...step, startedByUserId: step.userId });
    assert.equal(owner.mock.callCount(), 2, 'same owner and starter gets one event locally');
    assert.equal(internal.mock.callCount(), 1);
    assert.equal(b.sent.length, 1);
});

test('wrong installation, wrong channel, invalid frames and stale or reordered messages stay out', async t => {
    const a = network(), b = network(), c = network();
    const receive = t.mock.fn(), gap = t.mock.fn();
    const sender = startRunRelay(a.redis, secret, receive, () => {});
    const recipient = startRunRelay(b.redis, secret, receive, gap);
    const foreign = startRunRelay(c.redis, 'other-' + secret, receive, () => {});
    t.after(() => { sender.close(); recipient.close(); foreign.close(); });
    await tick();
    sender.publish(step);
    const [channel, first] = a.sent[0];
    b.subscriber.emit('message', 'other', first);
    b.subscriber.emit('message', channel, 'bad');
    b.subscriber.emit('message', channel, first.slice(0, -2) + (first.endsWith('00') ? '01' : '00'));
    b.subscriber.emit('message', channel, 'a'.repeat(100000));
    foreign.publish(step);
    assert.notEqual(c.sent[0][0], channel);
    b.subscriber.emit('message', channel, c.sent[0][1]);
    assert.equal(receive.mock.callCount(), 0);
    b.subscriber.emit('message', channel, first);
    gap.mock.resetCalls();
    sender.publish(step);
    sender.publish({ ...step, type: 'step.finished' });
    b.subscriber.emit('message', ...a.sent[2]);
    b.subscriber.emit('message', ...a.sent[1]);
    assert.equal(gap.mock.callCount(), 1, 'a sequence gap asks clients to reload persisted state');
    assert.equal(receive.mock.callCount(), 2);
    sender.publish(step);
    const then = Date.now();
    t.mock.method(Date, 'now', () => then + 65_000);
    b.subscriber.emit('message', ...a.sent[3]);
    assert.equal(receive.mock.callCount(), 2);
});

test('an old subscription acknowledgement cannot mark a disconnected process live', async t => {
    const { redis, subscriber, publisher } = network();
    const change = t.mock.fn();
    const relay = startRunRelay(redis, secret, () => {}, change);
    t.after(() => relay.close());
    subscriber.emit('close');
    await tick();
    assert.equal(change.mock.callCount(), 0);
    subscriber.emit('ready');
    await tick();
    subscriber.emit('close');
    subscriber.emit('ready');
    await tick();
    assert.deepEqual(change.mock.calls.map(c => c.arguments[0]), [true, false, true]);
    assert.equal(subscriber.subscriptions, 3);
    relay.close();
    for (const event of ['ready', 'message', 'close']) {
        assert.equal(subscriber.listenerCount(event), 0);
        assert.equal(publisher.listenerCount(event), 0);
    }
});

test('a rejected subscription stays degraded until a retry is acknowledged', async t => {
    const { redis, subscriber } = network();
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const change = t.mock.fn();
    const accept = subscriber.subscribe;
    subscriber.subscribe = async () => { throw Error('subscription refused'); };
    const relay = startRunRelay(redis, secret, () => {}, change);
    t.after(() => relay.close());
    await tick();
    assert.equal(change.mock.callCount(), 0);
    subscriber.subscribe = accept;
    t.mock.timers.tick(10_000);
    await tick();
    assert.deepEqual(change.mock.calls.map(c => c.arguments[0]), [true]);
    assert.equal(subscriber.subscriptions, 1);
});

test('an interrupted final publish also asks peers to refresh after reconnect', async t => {
    const a = network(), b = network();
    const reload = t.mock.fn();
    const sender = startRunRelay(a.redis, secret, () => {}, () => {});
    const recipient = startRunRelay(b.redis, secret, () => assert.fail('late data'), reload);
    t.after(() => { sender.close(); recipient.close(); });
    await tick();
    reload.mock.resetCalls();
    const publish = a.publisher.publish;
    a.publisher.publish = () => new Promise(() => {});
    sender.publish({ ...step, type: 'run.finished' });
    a.publisher.status = 'reconnecting';
    a.publisher.emit('close');
    a.publisher.publish = publish;
    a.publisher.status = 'ready';
    a.publisher.emit('ready');
    assert.equal(a.sent.length, 1);
    b.subscriber.emit('message', ...a.sent[0]);
    assert.equal(reload.mock.callCount(), 1);
});

test('a publisher outage sends one refresh on recovery without replaying old steps', async t => {
    const a = network(), b = network();
    const reload = t.mock.fn(), receive = t.mock.fn();
    const sender = startRunRelay(a.redis, secret, receive, () => {});
    const recipient = startRunRelay(b.redis, secret, receive, reload);
    t.after(() => { sender.close(); recipient.close(); });
    await tick();
    reload.mock.resetCalls();
    a.publisher.status = 'reconnecting';
    a.publisher.emit('close');
    for (let i = 0; i < 200; i++) sender.publish(step);
    assert.equal(a.sent.length, 0);
    a.publisher.status = 'ready';
    a.publisher.emit('ready');
    assert.equal(a.sent.length, 1);
    b.subscriber.emit('message', ...a.sent[0]);
    assert.equal(reload.mock.callCount(), 1);
    assert.equal(receive.mock.callCount(), 0);
    sender.publish(step);
    b.subscriber.emit('message', ...a.sent[1]);
    assert.equal(receive.mock.callCount(), 1);
});

test('Redis failures and a full publisher queue leave local consumers running', async t => {
    const { redis, publisher } = network();
    bus.startRunRelay(redis, secret);
    t.after(bus.stopRunRelay);
    const consumer = t.mock.fn();
    t.after(bus.onUserRunEvent(step.userId, consumer));
    await tick();
    publisher.publish = async () => { throw Error('offline'); };
    bus.emitRunEvent(step.type, step);
    await tick();
    const blocked = t.mock.fn(() => /** @type {Promise<number>} */ (new Promise(() => {})));
    publisher.publish = blocked;
    for (let i = 0; i < 1100; i++) bus.emitRunEvent(step.type, step);
    assert.equal(blocked.mock.callCount(), 1024);
    assert.equal(consumer.mock.callCount(), 1101);
});
