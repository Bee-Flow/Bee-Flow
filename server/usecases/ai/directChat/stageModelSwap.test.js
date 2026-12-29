// @typecheck strict
/**
 * The per-stage model swap of a step pipeline (./stageModelSwap.js) and the prompt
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

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { swapModelForActiveStage } = require('./stageModelSwap');

const MODELS = /** @type {Record<string, string>} */ ({ fast: 'm-fast', thinking: 'm-think', deep_thinking: 'm-deep', standard: 'm-flow' });

/** The swap's lookups, handed in. */
const DEPS = /** @type {any} */ ({
    describeStepMachineState: (/** @type {Array<{ id: string }>} */ skills, /** @type {string[]} */ activated) => ({ currentActiveId: activated[activated.length - 1] || skills[0].id }),
    resolveModelForTier: async (/** @type {string} */ tier) => MODELS[tier.slice(5)] || null,
    getProviderForModel: async (/** @type {string} */ id) => ({ providerType: 'test', url: '', apiKey: 'k', id }),
    getAdapter: () => ({ name: 'test' }),
});
const swap = (/** @type {any} */ turn) => swapModelForActiveStage(turn, DEPS);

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
        resolvedTier: 'thinking', activeStageTier: loaded,
        sessionSkills: [{ id: 's1', name: 'Draft', tier: stageTier }], activatedSessionSkillIds: ['s1'], completedSessionSkillIds: [],
        activeStageModelStageId: null, modelId: MODELS[loaded], tiers: {}, streamUsage: usage,
    });
}

test('a stage requesting GreenPT stops on provider failure even with a warm prefix on another host', async t => {
    const modelId = 'greenpt/glm-5.4';
    const turn = turnFor('fast', { prompt_tokens: 12000 });
    turn.tiers.fast = { modelId };
    const lookup = t.mock.fn(async (/** @type {string} */ id) => {
        assert.equal(id, modelId);
        throw new Error('Unavailable');
    });
    await assert.rejects(swapModelForActiveStage(turn, {
        ...DEPS, resolveModelForTier: async () => modelId, getProviderForModel: lookup,
    }), /unavailable on GreenPT EU/);
    assert.equal(lookup.mock.callCount(), 1);
    assert.deepEqual(turn.sent, []);
});

test('a lighter stage stays on the loaded model once the prefix is large', async () => {
    const turn = turnFor('fast', { prompt_tokens: 200, cached_tokens: 12_000, cache_creation_tokens: 300 });
    await swap(turn);
    assert.equal(turn.modelId, 'm-deep');
    assert.deepEqual(turn.sent, []);
});

test('a heavier stage is always swapped to', async () => {
    const turn = turnFor('deep_thinking', { prompt_tokens: 200, cached_tokens: 12_000 }, 'fast');
    await swap(turn);
    assert.equal(turn.modelId, 'm-deep');
    assert.equal(turn.activeStageTier, 'deep_thinking');
});

test('a lighter stage still swaps on a small prefix, or before the first round', async () => {
    const small = turnFor('fast', { prompt_tokens: 900 });
    await swap(small);
    assert.equal(small.modelId, 'm-fast');
    assert.equal(small.activeStageTier, 'fast');
    const first = turnFor('fast', null);
    await swap(first);
    assert.equal(first.modelId, 'm-fast');
});

test('a stage takes the destination speed even when two tiers share a model', async () => {
    const turn = turnFor('fast', null);
    turn.chatOptions = { serviceTier: 'ultrafast' };
    turn.tiers.fast = { modelId: 'm-fast' };
    await swap(turn);
    assert.equal(turn.chatOptions.serviceTier, undefined);
    turn.activeStageModelStageId = null;
    turn.tiers.fast.serviceTier = 'default';
    await swap(turn);
    assert.equal(turn.chatOptions.serviceTier, 'default');
});
