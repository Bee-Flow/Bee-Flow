// @typecheck strict
/**
 * The Flow tier's per-stage model swap (./stageModelSwap.js) and the prompt
 * cache. A swap sends the whole conversation to another model, whose cache is
 * cold; once that prefix is large, moving DOWN to a cheaper stage tier costs
 * more (a full cache write) than staying on the warm model (a cache read), and
 * the cheaper model then does the work. Pinned:
 *
 *   - a stage that asks for a heavier tier still gets it, however large the prefix;
 *   - a stage that asks for a lighter tier stays on the loaded model once the
 *     prefix is over AUTO_TIER_STAGE_SWAP_MIN_PREFIX tokens;
 *   - below it (or before the first round, when nothing was sent yet) the swap
 *     happens as before.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/stageModelSwap.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { installResolveStub } = require('../../../testUtils/stubRequire');

const MODELS = /** @type {Record<string, string>} */ ({ fast: 'm-fast', thinking: 'm-think', deep_thinking: 'm-deep', standard: 'm-flow' });

const restore = installResolveStub({
    '../../../core/tools/sessionSkillRuntime': {
        describeStepMachineState: (/** @type {Array<{ id: string }>} */ skills, /** @type {string[]} */ activated) => ({ currentActiveId: activated[activated.length - 1] || skills[0].id }),
    },
    '../../../core/llm/modelResolver': {
        resolveModelForTier: async (/** @type {string} */ tier) => MODELS[tier.slice(5)] || null,
    },
    '../../../core/aiAgent': { getProviderForModel: async (/** @type {string} */ id) => ({ providerType: 'test', url: '', apiKey: 'k', id }) },
    '../../../core/providers': { getAdapter: () => ({ name: 'test' }) },
});
after(restore);

const { swapModelForActiveStage } = require('./stageModelSwap');

/**
 * @param {string} stageTier
 * @param {Record<string, number> | null} usage the last round's usage
 * @param {string} [loaded] the tier whose model is loaded
 */
function turnFor(stageTier, usage, loaded = 'deep_thinking') {
    /** @type {Array<[string, unknown]>} */
    const sent = [];
    return /** @type {any} */ ({
        send: (/** @type {string} */ e, /** @type {unknown} */ d) => sent.push([e, d]), sent, userId: 'u1',
        isStandardTier: true, resolvedTier: 'standard', activeStageTier: loaded,
        sessionSkills: [{ id: 's1', name: 'Draft', tier: stageTier }], activatedSessionSkillIds: ['s1'], completedSessionSkillIds: [],
        activeStageModelStageId: null, modelId: MODELS[loaded], tiers: {}, streamUsage: usage,
    });
}

test('a lighter stage stays on the loaded model once the prefix is large', async () => {
    const turn = turnFor('fast', { prompt_tokens: 200, cached_tokens: 12_000, cache_creation_tokens: 300 });
    await swapModelForActiveStage(turn);
    assert.equal(turn.modelId, 'm-deep');
    assert.deepEqual(turn.sent, []);
});

test('a heavier stage is always swapped to', async () => {
    const turn = turnFor('deep_thinking', { prompt_tokens: 200, cached_tokens: 12_000 }, 'fast');
    await swapModelForActiveStage(turn);
    assert.equal(turn.modelId, 'm-deep');
    assert.equal(turn.activeStageTier, 'deep_thinking');
});

test('a lighter stage still swaps on a small prefix, or before the first round', async () => {
    const small = turnFor('fast', { prompt_tokens: 900 });
    await swapModelForActiveStage(small);
    assert.equal(small.modelId, 'm-fast');
    assert.equal(small.activeStageTier, 'fast');
    const first = turnFor('fast', null);
    await swapModelForActiveStage(first);
    assert.equal(first.modelId, 'm-fast');
});
