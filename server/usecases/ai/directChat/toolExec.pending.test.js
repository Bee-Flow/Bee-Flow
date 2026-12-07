/**
 * Direct chat announces a tool call while the model is still writing it (core/tools/toolPending.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/toolExec.pending.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { makeStreamCallback } = require('./toolExec');

function harness(overrides = {}) {
    const sends = [];
    const notebook = [];
    const toolCalls = [];
    const callback = makeStreamCallback({
        send: (type, data) => { sends.push([type, data]); },
        streamContent: () => {},
        getThinkingPart: () => ({}),
        maybeStreamNotebook: (name, partial) => notebook.push([name, partial]),
        streamUntok: { restore: (t) => t },
        isMuted: () => false,
        appendContent: () => {},
        appendThinking: () => {},
        getThinkingParts: () => [],
        pushToolCall: (tc) => toolCalls.push(tc),
        setLastResponseId: () => {},
        responseIdLog: '[test]',
        ...overrides,
    });
    return { callback, sends, notebook, toolCalls };
}

test('the call being written is announced by name once, offered tools only; the notebook still streams', () => {
    const { callback, sends, notebook, toolCalls } = harness({ isOfferedTool: (name) => name === 'create_word_document' });
    callback('tool_args_delta', { name: 'create_word_document', partial: '{"title":"Pl' });
    callback('tool_args_delta', { name: 'create_word_document', partial: '{"title":"Plan"' });
    callback('tool_use', { id: 't1', name: 'create_word_document', input: { title: 'Plan' } });
    callback('tool_args_delta', { name: 'not_offered', partial: '{"a":' });
    assert.deepStrictEqual(sends.filter(([type]) => type === 'tool_pending'), [['tool_pending', { name: 'create_word_document' }]]);
    assert.strictEqual(notebook.length, 3);
    assert.strictEqual(toolCalls.length, 1);
});

test('without an offered-tool check nothing is announced', () => {
    const { callback, sends } = harness();
    callback('tool_args_delta', { name: 'create_word_document', partial: '{"t' });
    assert.deepStrictEqual(sends, []);
});

test('a call the adapter dropped as malformed takes its announced row back', () => {
    const { callback, sends } = harness({ isOfferedTool: () => true });
    callback('tool_args_delta', { name: 'office_edit', partial: '{"file":' });
    callback('tool_use_invalid', { name: 'office_edit' });
    assert.deepStrictEqual(sends.map(([type]) => type), ['tool_pending', 'tool_pending_clear']);
});
