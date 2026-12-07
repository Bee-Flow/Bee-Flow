/**
 * Direct chat's adapter options.
 *
 * Run: node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/chatOptions.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { buildChatOptions } = require('./chatOptions');

function turn(overrides = {}) {
    return {
        tiers: {}, resolvedTier: 'standard', modelId: 'gpt-5.5', directChatTools: [],
        persistedAttachments: [], resolvedHistory: [], lastResponseId: null,
        clientAbort: new AbortController(), requestReasoningEffort: undefined,
        convId: 'c0ffee', ...overrides,
    };
}

test('the conversation is the prompt-cache routing key, as in the agent runtime', () => {
    // Before GPT-5.6, OpenAI and Azure route the prompt cache by this key; a
    // request without one is spread out and misses more often.
    const t = turn();
    buildChatOptions(t);
    assert.strictEqual(t.chatOptions.promptCacheKey, 'conv-c0ffee');
});

test('no conversation yet: no key, rather than one shared by every new chat', () => {
    const t = turn({ convId: null });
    buildChatOptions(t);
    assert.strictEqual(t.chatOptions.promptCacheKey, undefined);
});
