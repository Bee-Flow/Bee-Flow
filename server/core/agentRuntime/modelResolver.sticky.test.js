// @typecheck strict
/**
 * An agent on `auto` keeps the tier its conversation's previous turn ran on
 * (core/llm/tierStickiness.mts), as direct chat does: agents carry the largest
 * stable prompts (system prompt, tools, skills), so a change of model there
 * writes the most cache again. Unattended runs (mail triggers, Cowork) that
 * continue a conversation are held the same way.
 *
 * Run: cd server && node --test core/agentRuntime/modelResolver.sticky.test.js
 */

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../testUtils/stubRequire');

const TIERS = {
    fast: { modelId: 'small' },
    thinking: { modelId: 'mid' },
    deep_thinking: { modelId: 'big' },
};

const fx = {
    classifierTier: 'fast',
    /** @type {Record<string, unknown>[]} */
    classifierOpts: [],
    /** @type {{ tier: string, model: string, at: number, prefixTokens: number } | null} */
    previous: null,
    /** @type {Record<string, unknown>[]} */
    reads: [],
};

const restore = installResolveStub({
    '../aiAgent': { resolveModelId: (/** @type {string} */ m) => m || 'global-default' },
    '../../stores/configStore': {
        getConfig: async (/** @type {string} */ key) => (key === 'chat_model_tiers' ? TIERS : null),
    },
    '../entitlements/userTiers': { getPermittedTierKeys: async () => new Set(Object.keys(TIERS)) },
    '../llm/promptClassifier': {
        classifyWithLLM: async (/** @type {string} */ _m, /** @type {unknown} */ _t, /** @type {Record<string, unknown>} */ opts) => {
            fx.classifierOpts.push(opts);
            return { tier: fx.classifierTier, method: 'llm', reason: 'test' };
        },
    },
    '../../stores/usageStore': {
        getLastTurnTier: async (/** @type {Record<string, unknown>} */ args) => { fx.reads.push(args); return fx.previous; },
    },
});
after(restore);

const { resolveAgentModelWithTier } = require('./modelResolver');
const GLOBAL = { model: 'global-default' };

beforeEach(() => {
    fx.classifierTier = 'fast';
    fx.classifierOpts = [];
    fx.previous = null;
    fx.reads = [];
});

test('auto in an agent conversation keeps its heavier tier while the cache is warm', async () => {
    fx.previous = { tier: 'deep_thinking', model: 'big', at: Date.now() - 60_000, prefixTokens: 25_000 };
    const out = await resolveAgentModelWithTier('tier:auto', 'ok', GLOBAL, { userId: 'u1', conversationId: 'conv-a' });
    assert.deepStrictEqual(out, { modelId: 'big', tierKey: 'deep_thinking' });
    assert.deepStrictEqual(fx.reads, [{ conversationId: 'conv-a', userId: 'u1' }]);
    assert.strictEqual(fx.classifierOpts[0].previousTier, 'deep_thinking');
});

test('auto moves down after the cache went cold', async () => {
    fx.previous = { tier: 'deep_thinking', model: 'big', at: Date.now() - 3_600_000, prefixTokens: 25_000 };
    const out = await resolveAgentModelWithTier('tier:auto', 'what time is it', GLOBAL, { userId: 'u1', conversationId: 'conv-a' });
    assert.deepStrictEqual(out, { modelId: 'small', tierKey: 'fast' });
});

test('without a conversation (a first run) nothing is read and the classifier decides', async () => {
    fx.classifierTier = 'thinking';
    const out = await resolveAgentModelWithTier('tier:auto', 'analyse this', GLOBAL, { userId: 'u1' });
    assert.deepStrictEqual(out, { modelId: 'mid', tierKey: 'thinking' });
    assert.deepStrictEqual(fx.reads, []);
});
