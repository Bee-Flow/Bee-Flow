const test = require('node:test');
const assert = require('node:assert');

const { modelCopyOf, compactToolResultForLLM } = require('./toolModelCopy.mts');
const { MAX_TOOL_CONTENT_BYTES } = require('../../../core/agentRuntime/toolRound/toolContent');

test('a small result reaches the model whole, in both rounds', () => {
    assert.strictEqual(modelCopyOf({ ok: 1 }, true), '{"ok":1}');
    assert.strictEqual(modelCopyOf({ ok: 1 }, false), '{"ok":1}');
    assert.strictEqual(modelCopyOf('plain', false), 'plain');
});

test('an oversize result is cut at the agent runtime cap, with a marker the model can read', () => {
    const big = { cells: 'x'.repeat(MAX_TOOL_CONTENT_BYTES * 2) };
    for (const streamed of [true, false]) {
        const copy = modelCopyOf(big, streamed);
        assert.ok(copy.length < MAX_TOOL_CONTENT_BYTES + 200, `cut (${streamed ? 'streamed' : 'pre-check'})`);
        assert.match(copy, /tool output truncated/);
    }
    const text = modelCopyOf('y'.repeat(MAX_TOOL_CONTENT_BYTES + 10), false);
    assert.match(text, /tool output truncated/);
});

test('the undo payload of a sheet write stays with the client, never in the model copy', () => {
    const result = { documentId: 'd1', saved: 2, _sheetEdit: { tab: 't1', changes: { A1: { before: 'Sem', after: 'Harmen' } } } };
    assert.deepStrictEqual(compactToolResultForLLM(result), { documentId: 'd1', saved: 2 });
    assert.doesNotMatch(modelCopyOf(result, true), /Harmen/);
});
