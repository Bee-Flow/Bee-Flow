// @typecheck
/**
 * Unit tests: the adapter options a direct-chat turn is made with.
 *
 * Run: node --test usecases/ai/directChat/chatOptions.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { buildChatOptions } = require('./chatOptions');

/** @param {Record<string, unknown>} over */
function makeTurn(over = {}) {
    return /** @type {any} */ ({
        tiers: { fast: { maxTokens: 1000 } },
        resolvedTier: 'fast',
        modelId: 'mistral-small-latest',
        directChatTools: [],
        persistedAttachments: [],
        resolvedHistory: [],
        clientAbort: new AbortController(),
        lastResponseId: null,
        convId: 'c0ffee00-1111-2222-3333-444455556666',
        userOrgId: 'org-1',
        ...over,
    });
}

test('a conversation turn carries its conversation as the prompt-cache key', () => {
    const turn = makeTurn();
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.promptCacheKey, 'conv-c0ffee00-1111-2222-3333-444455556666');
});

test('no conversation: no cache key (never the user id)', () => {
    const turn = makeTurn({ convId: null });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.promptCacheKey, undefined);
});

test("the turn's organisation reaches the adapter, which scopes a shared self-hosted cache by it", () => {
    const turn = makeTurn();
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.orgId, 'org-1');
    const none = makeTurn({ userOrgId: null });
    buildChatOptions(none);
    assert.strictEqual(none.chatOptions.orgId, undefined);
});
