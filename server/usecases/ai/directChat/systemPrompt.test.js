/**
 * The default system prompt of a direct chat (./systemPrompt.js), used when
 * the administrator configured none: the model is Bee, as on the screens, and
 * is told it is an AI assistant.
 *
 * Run: cd server && node --test usecases/ai/directChat/systemPrompt.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_SYSTEM_PROMPT } = require('./systemPrompt');

test('the default prompt names the assistant Bee and says it is an AI assistant', () => {
    const first = DEFAULT_SYSTEM_PROMPT.split('\n')[0];
    assert.match(first, /^You are Bee — /);
    assert.match(first, /\bAI assistant\b/);
    assert.match(first, /Bee Flow/, 'the product it works in is still named');
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /BeeFlow/);
});

test('the rest of the prompt is still there', () => {
    for (const heading of ['## Core Principles', '## Formatting & Rich Output']) {
        assert.ok(DEFAULT_SYSTEM_PROMPT.includes(heading), heading);
    }
});
