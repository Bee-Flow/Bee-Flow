/**
 * What the product's own assistant is called in a prompt (./assistantName.mts):
 * "Bee", as on the screens, and still said to be an AI.
 *
 * Run: cd server && node --test core/llm/assistantName.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { ASSISTANT_NAME, ASSISTANT_IDENTITY } = require('./assistantName.mts');

test('the assistant is called Bee', () => {
    assert.equal(ASSISTANT_NAME, 'Bee');
});

test('a prompt introduces Bee as an AI assistant, in the words the AI Act disclosure check reads', () => {
    assert.equal(ASSISTANT_IDENTITY, 'Bee, the AI assistant');
    // The same pattern as DISCLOSURE_PATTERNS in compliance/checks/aia/art50-ai-disclosure.js.
    assert.match(`You are ${ASSISTANT_IDENTITY} taking part in a team chat.`, /\bAI assistant\b/i);
});
