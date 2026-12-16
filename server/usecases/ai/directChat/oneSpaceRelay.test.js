'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { Redis } = require('ioredis');
const { oneSpaceCapabilities, takeOneSpacePage } = require('../../../core/conversation/oneSpacePage.mts');

const socket = process.env.ONESPACE_TEST_SOCKET;
const secret = randomBytes(32).toString('hex');

async function worker(t, shared) {
    const child = fork(require.resolve('../../../testUtils/oneSpaceReceiptWorker.fixture.js'), [], {
        env: {
            NODE_ENV: 'test', SESSION_SECRET: secret, ONESPACE_ACTIONS: shared ? 'shared' : 'single',
            ...(shared ? { ONESPACE_TEST_SOCKET: socket, REDIS_URL: 'unix:' + socket } : {}),
        },
    });
    t.after(() => { if (!child.killed) child.kill(); });
    const [ready] = await once(child, 'message');
    assert.equal(ready.ready, true);
    const pending = new Map();
    let serial = 0;
    child.on('message', ({ request, failure, result }) => {
        const waiter = pending.get(request);
        pending.delete(request);
        if (failure) waiter.reject(new Error(failure));
        else waiter.resolve(result);
    });
    const send = (type, options = {}) => new Promise((resolve, reject) => {
        const request = ++serial;
        pending.set(request, { resolve, reject });
        child.send({ request, command: { type, ...options } });
    });
    send.shutdown = async () => { const closed = once(child, 'exit'); child.kill(); await closed; };
    return send;
}

test('a cluster without a shared transport advertises read access and rejects a legacy action request', () => {
    const saved = process.env;
    try {
        process.env = { ...saved, ONESPACE_ACTIONS: '', KUBERNETES_SERVICE_HOST: 'cluster', REDIS_URL: '' };
        const req = { connectorAuth: { orgId: 'company', ncUid: 'demo' }, body: {
            oneSpacePageVersion: 2, oneSpaceSessionId: 'e'.repeat(32), oneSpacePage: {
                app: 'files', pageId: 'files', label: 'Files', controls: [], sections: [],
            }, message: 'Fixture',
        } };
        assert.deepEqual(oneSpaceCapabilities(req), { oneSpacePageVersion: 1 });
        assert.throws(() => takeOneSpacePage(req), /cannot be used/);
        assert.deepEqual(req.body, { message: 'Fixture' });
        assert.deepEqual(oneSpaceCapabilities({}), {});
    } finally { process.env = saved; }
});

const calendar = { app: 'calendar', pageId: 'next', label: 'Private fixture', controls: [], sections: [], approval: 'all', flow: true };

async function checkPair(a, b) {
    const item = { ...await a('screen'), status: 'applied', oneSpacePage: calendar };
    for (const identity of [{ orgId: 'other' }, { ncUid: 'other' }, { userId: 'other' }]) {
        assert.equal(await b('result', { item, identity }), false);
    }
    assert.equal(await b('result', { item: { ...item, oneSpaceSessionId: '1'.repeat(32) } }), false);
    assert.equal(await b('result', { item }), true);
    assert.equal(await a('receipt'), 'applied');
    assert.equal(await a('result', { item }), false);
    const mismatch = { ...await b('screen'), status: 'applied', oneSpacePage: { ...calendar, approval: 'always' } };
    assert.equal(await a('result', { item: mismatch }), false);
    assert.equal(await b('receipt'), 'stale');
    const decline = { ...await a('native', { buffered: true }), approved: false };
    assert.equal(await b('decision', { item: decline }), 'declined');
    assert.equal(await a('receipt'), 'declined');
    assert.equal(await b('writes'), 0);
    const approve = { ...await a('native'), approved: true };
    const results = await Promise.all([a, b, b].map(send => send('decision', { item: approve })));
    assert.deepEqual(results.sort(), ['completed', 'unavailable', 'unavailable']);
    assert.equal(await a('receipt'), 'completed');
    const writes = await a('writes') + (b === a ? 0 : await b('writes'));
    assert.equal(writes, 1);
    const uncertain = { ...await a('native'), approved: true };
    assert.equal(await b('decision', { item: uncertain, interrupted: true }), 'uncertain');
    assert.equal(await a('receipt'), 'uncertain');
    assert.equal(await b('decision', { item: uncertain }), 'unavailable');
}

async function waitForPause(send) {
    for (let n = 0; n < 100 && !await send('paused'); n++) await delay(20);
    assert.equal(await send('paused'), true);
}

async function disconnectDuringCheck(a, b, afterWrite) {
    const before = await b('writes');
    const item = { ...await a('native'), approved: true };
    const decision = b('decision', { item, pause: afterWrite ? 'after' : true });
    await waitForPause(b);
    await a('disconnect');
    assert.equal(await a('receipt'), 'stopped');
    await b('resume');
    assert.equal(await decision, afterWrite ? 'uncertain' : 'unavailable');
    const fresh = { ...await a('screen'), status: 'applied', oneSpacePage: calendar };
    assert.equal(await b('decision', { item }), 'unavailable');
    assert.equal(await b('writes'), before + (afterWrite ? 1 : 0));
    assert.equal(await b('result', { item: fresh }), true);
    assert.equal(await a('receipt'), 'applied');
}

async function stopDuringCheck(a, b, replace) {
    const before = await b('writes');
    const item = { ...await a('native'), approved: true };
    const decision = b('decision', { item, pause: true });
    await waitForPause(b);
    if (replace) await b('screen');
    else await a('stop');
    await b('resume');
    assert.equal(await decision, 'unavailable');
    assert.equal(await b('writes'), before);
    assert.equal(await a('decision', { item }), 'unavailable');
}

test('single process receipts, simultaneous approvals, cancellation and expiry', { timeout: 15000 }, async t => {
    const a = await worker(t, false);
    await checkPair(a, a);
    await stopDuringCheck(a, a, false);
    const item = { ...await a('native'), approved: true };
    await a('clock', { advance: 101000 });
    assert.equal(await a('decision', { item }), 'unavailable');
    assert.equal(await a('receipt'), 'expired');
});

// Supply ONLY an isolated, empty Redis >= 6.2 through a local Unix socket.
test('another process can deliver a receipt without moving credentials or persisting content',
    { timeout: 30000, skip: !socket }, async t => {
        const client = new Redis({ path: socket, maxRetriesPerRequest: 0 });
        const subscriber = client.duplicate();
        t.after(() => { subscriber.disconnect(); client.disconnect(); });
        assert.equal(await client.dbsize(), 0, 'use a disposable empty Redis socket');
        const messages = [];
        subscriber.on('pmessage', (_, channel, body) => messages.push(channel + body));
        await subscriber.psubscribe('bf:onespace:v1:*');
        const [a, b] = await Promise.all([worker(t, true), worker(t, true)]);
        await checkPair(a, b);
        await stopDuringCheck(a, b, false);
        await stopDuringCheck(a, b, true);
        await disconnectDuringCheck(a, b, false);
        await disconnectDuringCheck(a, b, true);
        const item = { ...await a('native'), approved: true };
        await b('revoked', { revoke: true });
        assert.equal(await b('decision', { item }), 'unavailable');
        assert.equal(await a('receipt'), 'unavailable');
        const abandoned = { ...await a('native'), approved: true };
        await a.shutdown();
        await b('revoked', { revoke: false });
        assert.equal(await b('decision', { item: abandoned }), 'unavailable');
        const keys = await client.keys('bf:onespace:v1:*');
        assert.equal(keys.length, 1);
        assert.ok(await client.ttl(keys[0]) > 0);
        const pointer = await client.get(keys[0]);
        assert.match(pointer, /^[a-f0-9]{64}$/);
        assert.ok(messages.length > 10);
        assert.doesNotMatch([...keys, pointer, ...messages].join(' '), /Private fixture|Synthetic proposal|company|demo|thread|eeeeeeeeeeeeeeee/);
    });
