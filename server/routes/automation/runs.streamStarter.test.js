'use strict';

/**
 * GET /_runs/stream (run-watch F8): an editor who starts a run of somebody
 * else's automation runs it AS THE OWNER (the event's userId), so the stream
 * also passes an event whose startedByUserId is the subscriber. Everything
 * else stays out, and a run on its starter's own connections still carries no
 * data on its events (runHeartbeat.makeLifecycleEmitter's hideData).
 *
 * Run: node --test routes/automation/runs.streamStarter.test.js
 */
process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');

// Nothing here reads a store: the stream route only subscribes to the bus.
const { runRoute } = require('../../testUtils/routeHandlers');
const router = require('./runs');
const { emitRunEvent, emitRunClosed } = require('../../core/runEventBus');
const { makeLifecycleEmitter } = require('../../core/automationRunner/runHeartbeat');
after(() => { setImmediate(() => process.exit(process.exitCode || 0)); });

const stream = runRoute(router, 'get', '/_runs/stream');

/** Subscribe as `me`; returns the events received and a close function. */
async function subscribe(me, query = {}) {
    const req = Object.assign(new EventEmitter(), { query, session: { user: { id: me } } });
    const res = Object.assign(new EventEmitter(), {
        chunks: /** @type {string[]} */ ([]),
        setHeader() {}, flushHeaders() {}, write(c) { this.chunks.push(c); return true; },
        writableEnded: false, destroyed: false,
    });
    await stream(req, res);
    const events = () => res.chunks.filter((c) => c.startsWith('data: ')).map((c) => JSON.parse(c.slice(6)));
    return { events, res, close: () => req.emit('close') };
}

test('the starter of a run on someone else\'s automation receives its events; strangers do not', async () => {
    const editor = await subscribe('editor3');
    const owner = await subscribe('owner1');
    const stranger = await subscribe('someone');
    emitRunEvent('run.started', { runId: 'r1', automationId: 'a1', userId: 'owner1', startedByUserId: 'editor3', rootRunId: 'r1' });
    emitRunEvent('run.finished', { runId: 'r2', automationId: 'a1', userId: 'owner1', startedByUserId: 'other', rootRunId: 'r2', status: 'success' });
    assert.deepStrictEqual(editor.events().map((e) => e.runId), ['r1']);
    assert.deepStrictEqual(owner.events().map((e) => e.runId), ['r1', 'r2']);
    assert.deepStrictEqual(stranger.events(), []);
    for (const s of [editor, owner, stranger]) s.close();
});

test('an event without startedByUserId is scoped to its owner, as before', async () => {
    const editor = await subscribe('editor3');
    emitRunEvent('run.started', { runId: 'r3', automationId: 'a1', userId: 'owner1', rootRunId: 'r3' });
    assert.deepStrictEqual(editor.events(), []);
    editor.close();
});

test('the automation scope still narrows the starter\'s stream', async () => {
    const editor = await subscribe('editor3', { automationId: 'a2' });
    emitRunEvent('run.started', { runId: 'r4', automationId: 'a1', userId: 'owner1', startedByUserId: 'editor3' });
    emitRunEvent('run.started', { runId: 'r5', automationId: 'a2', userId: 'owner1', startedByUserId: 'editor3' });
    assert.deepStrictEqual(editor.events().map((e) => e.runId), ['r5']);
    editor.close();
});

test('live-mode tests carry the test flag on start, so the log can apply its filter immediately', async () => {
    const owner = await subscribe('owner1');
    try {
        for (const isTest of [true, false]) {
            const run = { id: isTest ? 'trial' : 'production', isTest };
            const emit = makeLifecycleEmitter({ run, automation: { id: 'a1', userId: 'owner1' }, effectiveMode: 'live' });
            emit('run.started', { mode: 'live' });
            assert.strictEqual(owner.events().at(-1).isTest, isTest);
        }
    } finally { owner.close(); }
});

test('a run on its starter\'s own connections still streams no data to anyone', async () => {
    const editor = await subscribe('editor3');
    const owner = await subscribe('owner1');
    const run = { id: 'r6', rootRunId: 'r6', connectionsMode: 'caller', startedByUserId: 'editor3' };
    const emit = makeLifecycleEmitter({ run, automation: { id: 'a1', userId: 'owner1' }, effectiveMode: 'live' });
    emit('run.failed', { status: 'error', errorClass: 'Boom', error: 'secret detail of the starter', summary: 'their data' });
    emitRunClosed({ ...run, automationId: 'a1', userId: 'owner1' }, { status: 'cancelled', summary: 'Closed without an answer' });
    for (const sub of [owner, editor]) {
        const got = sub.events().filter((e) => e.runId === 'r6');
        // The lifecycle emitter stamps startedByUserId once WI-01 lands; the
        // closed-run emitter always does. Whoever receives them gets no data.
        for (const e of got) {
            assert.strictEqual(e.error, undefined, JSON.stringify(e));
            assert.strictEqual(e.summary, undefined, JSON.stringify(e));
        }
    }
    assert.ok(owner.events().some((e) => e.runId === 'r6' && e.status === 'error'), 'the owner hears the failure');
    assert.ok(editor.events().some((e) => e.runId === 'r6' && e.status === 'cancelled'), 'the starter hears the close');
    owner.close(); editor.close();
});

test('missing ownership or workflow scope never turns a stream into a broadcast', async () => {
    const personal = await subscribe('me');
    const scoped = await subscribe('me', { automationId: 'a1' });
    try {
        emitRunEvent('run.failed', { runId: 'no-owner', automationId: 'a1', startedByUserId: 'me' });
        emitRunEvent('run.failed', { runId: 'no-scope', userId: 'me' });
        assert.deepStrictEqual(scoped.events(), []);
        assert.deepStrictEqual(personal.events().map(e => e.runId), ['no-scope']);
    } finally { scoped.close(); personal.close(); }
});

test('each of 500 streams gets just its own events and detaches even if only the response ended', async () => {
    const list = await Promise.all(Array.from({ length: 500 }, (_, i) => subscribe(`participant${i}`)));
    try {
        for (let i = 0; i < list.length; i++) {
            const userId = `participant${i}`;
            emitRunEvent('run.started', { runId: `r${i}`, userId, startedByUserId: userId });
        }
        list.forEach((s, i) => {
            s.res.emit(['close', 'finish', 'error'][i % 3]);
            emitRunEvent('step.finished', { runId: 'late', userId: `participant${i}` });
            assert.deepStrictEqual(s.events().map(e => e.runId), [`r${i}`]);
        });
    } finally { for (const s of list) s.close(); }
});

test('a very slow receiver is disconnected so its event queue cannot grow without bound', async () => {
    const slow = await subscribe('me');
    try {
        let ended = false;
        Object.assign(slow.res, { writableLength: 300000, end: () => { ended = true; } });
        emitRunEvent('step.started', { userId: 'me', runId: 'r1' });
        assert.ok(ended);
        slow.res.writableLength = 0;
        emitRunEvent('step.finished', { userId: 'me', runId: 'r1' });
        assert.deepStrictEqual(slow.events(), []);
    } finally { slow.close(); }
});

test('a multi-process server without Redis signals reconciliation and still serves scoped local runs', async () => {
    const bus = require('../../core/runEventBus');
    const previous = process.env.DB_POOL_PROCESSES;
    process.env.DB_POOL_PROCESSES = '2';
    bus.startRunRelay(null, undefined);
    try {
        const view = await subscribe('editor', { automationId: 'a' });
        try {
            assert.deepStrictEqual(view.res.chunks, ['event: runs.delivery\ndata: {"live":false}\n\n']);
            emitRunEvent('step.started', { runId: 'other', userId: 'editor', automationId: 'b' });
            emitRunEvent('step.started', { runId: 'visible', userId: 'owner', startedByUserId: 'editor', automationId: 'a' });
            assert.deepStrictEqual(view.events().map(e => e.runId), ['visible']);
        } finally { view.close(); }
    } finally {
        bus.stopRunRelay();
        if (previous === undefined) delete process.env.DB_POOL_PROCESSES;
        else process.env.DB_POOL_PROCESSES = previous;
    }
});
