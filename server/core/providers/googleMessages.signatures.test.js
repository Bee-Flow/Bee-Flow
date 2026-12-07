// @typecheck strict
/**
 * Gemini 3 and 4 reject a function call in the current turn that carries no
 * thought signature (400). A history built by another model (the Flow-tier
 * stage swap, an auto-tier fallback) has none, so normalizeGoogleMessages
 * fills the first call of each model step in the current turn with the value
 * Google documents for calls that did not come from this model.
 *
 * Run: node --test core/providers/googleMessages.signatures.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');

const { normalizeGoogleMessages, SKIP_THOUGHT_SIGNATURE } = require('./googleMessages.mts');

/** @type {(id: string, name: string, extra?: Record<string, unknown>) => any} */
const call = (id, name, extra = {}) => ({ id, type: 'function', function: { name, arguments: '{}' }, ...extra });

const HISTORY = [
    { role: 'system', content: 'S' },
    { role: 'user', content: 'old question' },
    { role: 'assistant', content: null, tool_calls: [call('o1', 'old_tool')] },
    { role: 'tool', tool_call_id: 'o1', content: '{}' },
    { role: 'assistant', content: 'old answer' },
    { role: 'user', content: 'new question' },
    { role: 'assistant', content: null, tool_calls: [call('n1', 'activate_session_skill'), call('n2', 'second')] },
    { role: 'tool', tool_call_id: 'n1', content: '{}' },
    { role: 'tool', tool_call_id: 'n2', content: '{}' },
    { role: 'assistant', content: null, tool_calls: [call('n3', 'third', { _thought_signature: 'REAL' })] },
    { role: 'tool', tool_call_id: 'n3', content: '{}' },
];

/** @param {any[]} contents @returns {any[]} */
const fcParts = (contents) => contents.flatMap((c) => c.parts.filter((/** @type {any} */ p) => p.functionCall));

test('Gemini 3+: the first unsigned call of each step in the current turn gets the skip value', () => {
    const { contents } = normalizeGoogleMessages(HISTORY, { modelId: 'gemini-3.1-pro-preview' });
    const [old, first, second, third] = fcParts(contents);
    assert.strictEqual(old.thoughtSignature, undefined, 'earlier turns are not validated and stay as they were');
    assert.strictEqual(first.thoughtSignature, SKIP_THOUGHT_SIGNATURE);
    assert.strictEqual(second.thoughtSignature, undefined, 'only the first call of a step needs one');
    assert.strictEqual(third.thoughtSignature, 'REAL', 'a real signature is never replaced');
});

test('Gemini 2.5 and calls without a model id are left alone', () => {
    for (const opts of [{ modelId: 'gemini-2.5-flash' }, undefined]) {
        const { contents } = normalizeGoogleMessages(HISTORY, opts);
        assert.ok(fcParts(contents).every((/** @type {any} */ p) => p.thoughtSignature !== 'skip_thought_signature_validator'));
    }
});

test('a late system message does not start a new turn: the call before it still counts as current', () => {
    const msgs = [
        { role: 'user', content: 'q' },
        { role: 'assistant', content: null, tool_calls: [call('a', 'x')] },
        { role: 'tool', tool_call_id: 'a', content: '{}' },
        { role: 'system', content: 'guard' },
    ];
    const { contents } = normalizeGoogleMessages(msgs, { modelId: 'gemini-4-neon' });
    assert.strictEqual(fcParts(contents)[0].thoughtSignature, SKIP_THOUGHT_SIGNATURE);
});
