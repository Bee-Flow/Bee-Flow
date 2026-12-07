/**
 * The agent chat announces a tool call while the model is still writing it (core/tools/toolPending.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/agentRuntime/chatStream/nativeAdapterStream.pending.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const usageStore = require('../../../stores/usageStore');
const { streamNativeAdapterRound } = require('./nativeAdapterStream');

function turnWith(events, toolNames) {
    const seen = [];
    const parts = [];
    return {
        seen,
        args: {
            agent: { name: 'A', model: 'tier:fast' }, agentId: 'a1', userId: 'u1', messageMetadata: {},
            config: { providerType: 'fake', apiKey: 'k', url: 'http://x' }, modelToUse: 'fake-model', conversation: null,
            tools: toolNames.map((name) => ({ type: 'function', function: { name } })), signal: null,
            onEvent: (type, data) => seen.push([type, data]), regexConfig: null,
            guardrailViolation: null, _forceFinalAnswer: false,
            effectiveSystemPrompt: 'sys', effectiveVolatilePrompt: '', finalMessages: [{ role: 'user', content: 'hi' }],
            tierSettings: {}, _adapterIsLocal: false, _streamCallStart: Date.now(),
            _thinking: '', _thinkingParts: parts, _thinkingSnapshotFrom: 0,
            _getThinkingPart: (id) => { let p = parts.find((x) => x.id === id); if (!p) { p = { id, text: '' }; parts.push(p); } return p; },
            providerAdapter: { stream: async (_k, _u, _m, _msgs, _o, onEvent) => { for (const [type, data] of events) onEvent(type, data); } },
        },
    };
}

const pendingOf = (seen) => seen.filter(([type]) => type.startsWith('tool_pending'));

test('a tool call being written is announced by name, once, and only for a tool offered this round', async (t) => {
    t.mock.method(usageStore, 'logUsage', async () => {});
    const { seen, args } = turnWith([
        ['tool_args_delta', { name: 'create_word_document', partial: '{"title":"Pla' }],
        ['tool_args_delta', { name: 'create_word_document', partial: '{"title":"Plan","body":"..."' }],
        ['tool_use', { id: 't1', name: 'create_word_document', input: { title: 'Plan' } }],
        ['tool_args_delta', { name: 'not_offered', partial: '{"a":1' }],
        ['done', {}],
    ], ['create_word_document']);

    await streamNativeAdapterRound(args);

    assert.deepStrictEqual(pendingOf(seen), [['tool_pending', { name: 'create_word_document' }]]);
});

test('a call the adapter dropped as malformed takes its announced row back', async (t) => {
    t.mock.method(usageStore, 'logUsage', async () => {});
    const { seen, args } = turnWith([
        ['tool_args_delta', { name: 'office_edit', partial: '{"file":' }],
        ['tool_use_invalid', { name: 'office_edit', error: 'bad json' }],
        ['text', { text: 'ok' }],
        ['done', {}],
    ], ['office_edit']);

    const out = await streamNativeAdapterRound(args);

    assert.deepStrictEqual(pendingOf(seen).map(([type]) => type), ['tool_pending', 'tool_pending_clear']);
    assert.strictEqual(out._invalidToolCalls.length, 1, 'the dropped call is still collected for the nudge');
});
