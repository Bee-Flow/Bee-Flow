'use strict';

/**
 * The tool calls of one round of llmClient.runToolLoop (toolCallBatch.mts): read-only calls the
 * caller names in `concurrentTools` run together (at most TOOL_CALL_CONCURRENCY at a time), every
 * other call is a barrier, the answers keep the order the model asked for, and a call that throws
 * is an `Error:` answer for that call only. Without `concurrentTools` everything runs one by one,
 * as before. Driven with a fake model (`chat`) and tools on timers; the run-log trace shows the
 * rounds, so the tests also pin that a batch costs ONE round.
 *
 * Run: cd server && node --test core/llm/llmClient.toolBatch.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const llmClient = require('./llmClient');
const { observedLoopClient } = require('../../appStudio/runLog/roundTrace.mts');
const { captureStep } = require('../../appStudio/runLog/runTrace.mts');
const { TOOL_CALL_CONCURRENCY } = require('./toolCallBatch.mts');

const call = (id, name, args) => ({ id, function: { name, arguments: JSON.stringify(args) } });

/** A model that asks for `calls` in round 1 and answers in round 2; `seen` keeps the options of every round. */
function fakeClient(calls) {
    const answers = [
        { content: null, toolCalls: calls, usage: { prompt_tokens: 900, completion_tokens: 40 } },
        { content: 'Answered.', toolCalls: [], usage: { prompt_tokens: 1300, completion_tokens: 25 } },
    ];
    const client = Object.create(Object.getPrototypeOf(llmClient));
    client.seen = [];
    client.chat = async (_m, _msgs, options) => { client.seen.push(options); return answers.shift(); };
    return client;
}

/** Tools on timers: a lookup of `ms` milliseconds; tracks how many ran at once and the start order. */
function timedTools() {
    const state = { inFlight: 0, maxInFlight: 0, started: [] };
    const executeTool = async (name, args) => {
        state.started.push(args.search || name);
        state.inFlight += 1;
        state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
        await new Promise((r) => setTimeout(r, args.ms || 5));
        state.inFlight -= 1;
        if (args.fail) throw new Error(`no table ${args.search}`);
        return { search: args.search, returned: 1 };
    };
    return { state, executeTool };
}

const toolAnswers = (messages) => messages.filter((m) => m.role === 'tool').map((m) => [m.tool_call_id, m.content]);

test('a batch of lookups in one round runs at the same time and answers in the order asked', async () => {
    const client = fakeClient([
        call('a', 'lookup_table', { search: 'TORVEL drill', ms: 60 }),
        call('b', 'lookup_table', { search: 'VANTRO saw', ms: 5 }),
        call('c', 'lookup_table', { search: 'TORVEL 16A', ms: 30 }),
    ]);
    const { state, executeTool } = timedTools();
    const t0 = Date.now();
    const { value, trace } = await captureStep(() => observedLoopClient(client).runToolLoop(
        'm', [{ role: 'user', content: 'q' }], [], { concurrentTools: (n) => n === 'lookup_table' }, executeTool, 4,
    ));
    const took = Date.now() - t0;
    assert.equal(value.content, 'Answered.');
    assert.equal(state.maxInFlight, 3, 'all three lookups were in flight together');
    assert.ok(took < 60 + 30 + 5, `the round cost the slowest lookup, not the sum (${took} ms)`);
    assert.deepEqual(toolAnswers(value.messages), [
        ['a', '{"search":"TORVEL drill","returned":1}'],
        ['b', '{"search":"VANTRO saw","returned":1}'],
        ['c', '{"search":"TORVEL 16A","returned":1}'],
    ]);
    // One round of lookups, then the answer: two model calls.
    assert.equal(trace.rounds, 2);
    assert.equal(value.toolCallRounds, 1);
    assert.ok(client.seen.every((o) => !('concurrentTools' in o)), 'the option never reaches the provider');
});

test('without concurrentTools the calls run one by one, as before', async () => {
    const client = fakeClient([call('a', 'lookup_table', { search: 'x', ms: 10 }), call('b', 'lookup_table', { search: 'y', ms: 10 })]);
    const { state, executeTool } = timedTools();
    const res = await client.runToolLoop('m', [], [], {}, executeTool, 4);
    assert.equal(state.maxInFlight, 1);
    assert.deepEqual(toolAnswers(res.messages).map(([id]) => id), ['a', 'b']);
});

test('a tool that changes state is a barrier, a failing read is an error for that call only, and the pool is bounded', async () => {
    const reads = Array.from({ length: TOOL_CALL_CONCURRENCY + 4 }, (_, i) => call(`r${i}`, 'lookup_table', { search: `r${i}`, ms: 15, fail: i === 1 }));
    const client = fakeClient([...reads.slice(0, 2), call('w', 'write_row', { search: 'w', ms: 5 }), ...reads.slice(2)]);
    const { state, executeTool } = timedTools();
    const res = await client.runToolLoop('m', [], [], { concurrentTools: (n) => n === 'lookup_table' }, executeTool, 4);
    const answers = toolAnswers(res.messages);
    assert.deepEqual(answers.map(([id]) => id), ['r0', 'r1', 'w', ...reads.slice(2).map((c) => c.id)]);
    assert.equal(answers[1][1], 'Error: no table r1');
    assert.equal(state.maxInFlight, TOOL_CALL_CONCURRENCY, 'never more than the bound at once');
    // The write started only after both reads before it, and before every read after it.
    assert.deepEqual(state.started.slice(0, 3).sort(), ['r0', 'r1', 'w'].sort());
    assert.equal(state.started[2], 'w');
});
