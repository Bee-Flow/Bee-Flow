'use strict';

/**
 * The model rounds of an AI step's tool loop in its run-log trace (roundTrace.mts), run through
 * the real llmClient.runToolLoop with a fake `chat`: round 1 → its lookup_table calls → round 2
 * → the answer, each with its duration, tool calls and tokens. The loop's answer is unchanged.
 *
 * Run: cd server && node --test appStudio/runLog/roundTrace.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const llmClient = require('../../core/llm/llmClient');
const { observedLoopClient } = require('./roundTrace.mts');
const { traceLookup } = require('./lookupTrace.mts');
const { captureStep } = require('./runTrace.mts');

/** A client whose model asks for two lookups in round 1 and answers in round 2. */
function fakeClient() {
    const answers = [
        { content: null, toolCalls: [
            { id: 'a', function: { name: 'lookup_table', arguments: '{"search":"TORVEL 16A"}' } },
            { id: 'b', function: { name: 'lookup_table', arguments: '{"search":"VANTRO 5G1.5"}' } },
        ], usage: { prompt_tokens: 900, completion_tokens: 40 } },
        { content: 'Both found.', toolCalls: [], usage: { prompt_tokens: 1300, completion_tokens: 25 } },
    ];
    const client = Object.create(Object.getPrototypeOf(llmClient));
    client.chat = async () => answers.shift();
    return client;
}

const executeTool = async (_name, args) => {
    traceLookup({ table: 'tbl_parts', args, output: { returned: 1, total: 1 }, ms: 3, maxCalls: 8, counted: true });
    return '{"returned":1}';
};

test('round 1, its lookups, round 2: in order, with durations, tool calls and tokens', async () => {
    const { value, trace } = await captureStep(() => observedLoopClient(fakeClient()).runToolLoop('m', [{ role: 'user', content: 'q' }], [], {}, executeTool, 4));
    assert.equal(value.content, 'Both found.');
    assert.deepEqual(trace.events.map((e) => `${e.type}${e.round ?? e.call}`), ['model1', 'lookup1', 'lookup2', 'model2']);
    const [r1, , , r2] = trace.events;
    assert.deepEqual([r1.kind, r1.toolCalls, r1.inputTokens, r1.outputTokens], ['round', 2, 900, 40]);
    assert.deepEqual([r2.toolCalls, r2.inputTokens], [0, 1300]);
    assert.equal(trace.rounds, 2);
    assert.equal(trace.lookupCalls, 2);
    assert.ok(trace.stepMs >= trace.modelMs);
});

test('outside a step the client is itself, and a failing round is recorded and still throws', async () => {
    const client = fakeClient();
    assert.equal(observedLoopClient(client), client);
    client.chat = async () => { throw new Error('provider down'); };
    let trace = null;
    await assert.rejects(captureStep(async () => {
        try { await observedLoopClient(client).runToolLoop('m', [], [], {}, executeTool, 4); } finally {
            trace = require('./runTrace.mts').currentStepTrace();
        }
    }), /provider down/);
    assert.deepEqual(trace.events, [{ type: 'model', round: 1, kind: 'round', ms: trace.events[0].ms, failed: true }]);
});
