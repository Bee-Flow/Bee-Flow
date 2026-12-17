// @typecheck
/**
 * The timing line of a direct-chat turn: time to the first text, the model rounds and the tools each round ran.
 *
 * Run: cd server && node --test usecases/ai/directChat/turnTiming.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { createTurnTiming, timedSend, timedRound, timedTool, timingLine, logTurnTiming } = require('./turnTiming.mts');

/** A clock the test moves by hand. */
function clock(start = 1000) {
    let at = start;
    return { now: () => at, tick: (/** @type {number} */ ms) => { at += ms; } };
}

test('one line: first text, total, the rounds and the tools of each round', async () => {
    const c = clock();
    const timing = createTurnTiming(c.now(), c.now);
    /** @type {Array<[string, unknown]>} */
    const sent = [];
    const send = timedSend(timing, (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push([event, data]); return true; });

    c.tick(200);
    send('phase', { name: 'streaming_start' });
    await timedRound(timing, async () => { c.tick(900); });
    await Promise.all([
        timedTool(timing, (async () => { await null; c.tick(2100); return { _toolName: 'agent_search' }; })()),
        timedTool(timing, (async () => ({ _toolName: 'read_url' }))()),
    ]);
    assert.equal(await timedRound(timing, async () => {
        c.tick(300);
        assert.equal(send('content', { text: 'Hello' }), true, 'the event goes on to the client, with its answer');
        c.tick(700);
        send('content', { text: ' again' });
        return 'streamed';
    }), 'streamed');

    assert.deepStrictEqual(sent.map(([event]) => event), ['phase', 'content', 'content']);
    assert.equal(timingLine(timing), '[DirectChat] timing firstText=3500ms total=4200ms rounds=2 roundMs=[900,1000] tools=[[agent_search:2100,read_url:2100],[]]');
});

test('a turn without text or rounds, a failed round and a failed tool', async () => {
    const c = clock();
    const timing = createTurnTiming(c.now(), c.now);
    c.tick(50);
    assert.equal(timingLine(timing), '[DirectChat] timing firstText=- total=50ms rounds=0 roundMs=[] tools=[]');

    await assert.rejects(timedRound(timing, async () => { c.tick(120); throw new Error('provider down'); }), /provider down/);
    await assert.rejects(timedTool(timing, (async () => { await null; c.tick(30); throw new Error('tool broke'); })()), /tool broke/);
    assert.equal(timingLine(timing), '[DirectChat] timing firstText=- total=200ms rounds=1 roundMs=[120] tools=[[?:30]]');
});

test('a late token after disconnect or end is never timed as visible text', () => {
    for (const response of [{ destroyed: true, writableEnded: false }, { destroyed: false, writableEnded: true }]) {
        const timing = createTurnTiming(0, () => 10);
        const send = timedSend(timing, (/** @type {string} */ _event, /** @type {unknown} */ _data) => undefined, response);
        send('content', { text: 'late' });
        assert.strictEqual(timing.firstTextAt, null);
    }
});

test('the line carries tool names and numbers only, never what the person or the model wrote', async () => {
    const c = clock();
    const timing = createTurnTiming(c.now(), c.now);
    const send = timedSend(timing, (/** @type {string} */ _event, /** @type {unknown} */ _data) => undefined);
    await timedRound(timing, async () => { send('content', { text: 'SECRET ANSWER' }); });
    await timedTool(timing, Promise.resolve({ _toolName: 'agent_search', content: 'SECRET RESULT', _toolResult: 'SECRET RESULT' }));
    assert.doesNotMatch(timingLine(timing), /SECRET/);
});

test('a turn built without a timing (a test, another caller) runs as before and logs nothing', async () => {
    const send = () => 'sent';
    assert.equal(timedSend(undefined, send), send);
    assert.equal(await timedRound(undefined, async () => 7), 7);
    assert.deepStrictEqual(await timedTool(undefined, Promise.resolve({ _toolName: 'x' })), { _toolName: 'x' });
    assert.equal(timingLine(undefined), null);
    /** @type {string[]} */
    const lines = [];
    logTurnTiming(undefined, (line) => lines.push(line));
    logTurnTiming(createTurnTiming(0, () => 5), (line) => lines.push(line));
    assert.deepStrictEqual(lines, ['[DirectChat] timing firstText=- total=5ms rounds=0 roundMs=[] tools=[]']);
});
