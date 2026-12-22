// @typecheck
/**
 * Unit tests: the adapter options a direct-chat turn is made with: the prompt-cache key,
 * the organisation, and the output cap (the tier as stored, held to the model's own
 * ceiling; 0 is the model's maximum; the webpage builder's floor within the ceiling).
 *
 * Run: node --test usecases/ai/directChat/chatOptions.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { buildChatOptions } = require('./chatOptions');
const { TIER_DEFAULTS } = require('../../../core/llm/modelResolver');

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

// ── The output cap ──

function turnFor({ modelId = 'claude-haiku-4-5', tier = {}, tools = [] } = {}) {
    return /** @type {Parameters<typeof buildChatOptions>[0]} */ (/** @type {unknown} */ ({
        tiers: { fast: tier }, resolvedTier: 'fast', modelId, directChatTools: tools,
        clientAbort: new AbortController(), lastResponseId: null, persistedAttachments: [],
    }));
}

test('a stored cap above the model ceiling is clamped', () => {
    const turn = turnFor({ tier: { maxTokens: 131072 } });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.maxTokens, 64_000);
});

test('0 on the tier is the model maximum', () => {
    const turn = turnFor({ modelId: 'claude-opus-5', tier: { maxTokens: 0 } });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.maxTokens, 128_000);
});

test('a tier without a value gets its default', () => {
    const turn = turnFor({ tier: {} });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.maxTokens, TIER_DEFAULTS.fast.maxTokens);
});

test('the webpage builder floor applies within the model ceiling', () => {
    const tools = [{ function: { name: 'webpage_file_write' } }];
    const turn = turnFor({ modelId: 'gemini-2.0-flash', tier: { maxTokens: 2048 }, tools });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.maxTokens, 8192);
});

test('speed is taken from the resolved model tier and cannot be carried to another model', () => {
    const { tierChatOptions } = require('./chatOptions');
    const chosen = { modelId: 'shared', serviceTier: 'fast', reasoningEffort: 'high' };
    const options = tierChatOptions('thinking', chosen, 'shared');
    assert.strictEqual(options.serviceTier, 'fast');
    assert.strictEqual(options.reasoningEffort, 'high');
    assert.strictEqual(tierChatOptions('fast', chosen, 'fallback').serviceTier, undefined);
    assert.strictEqual(tierChatOptions('fast', { modelId: 'shared' }, 'shared').serviceTier, undefined);
});
