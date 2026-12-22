// @typecheck strict
/**
 * The tier that produced an agent's model travels with the model id.
 *
 * Only this resolver knows which tier was used — it is either the one the agent
 * declared or the one the classifier picked. Dropping it forced the caller to
 * reverse-map the model id back to a tier, and that guess is ambiguous the
 * moment two tiers share one model: on a self-hosted box with a single good
 * model ALL tiers do, so the settings came from whichever key `chat_model_tiers`
 * happened to be stored under first (Postgres jsonb: shortest key wins, i.e.
 * `pro`). Agents then ran on Deep Thinking's ceiling and reasoning effort
 * without anyone configuring it.
 *
 * Run: cd server && node --test --test-force-exit core/agentRuntime/modelResolver.tierCarry.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../testUtils/stubRequire');

// All six tiers on one model — the self-hosted shape this bug lived in.
const ONE_MODEL_TIERS = {
    pro: { modelId: 'gemma-4-26b-a4b', maxTokens: 12288, reasoningEffort: 'high' },
    fast: { modelId: 'gemma-4-26b-a4b', maxTokens: 2048, reasoningEffort: 'none' },
    thinking: { modelId: 'gemma-4-26b-a4b', maxTokens: 8192, reasoningEffort: 'medium' },
};

/** @type {Record<string, unknown>} */
const overrides = {};
let classifierTier = 'thinking';
/** @type {Record<string, unknown>[]} */
let classifierOpts = [];
/** The conversation's previous turn, as the usage log would give it (core/llm/tierStickiness.mts). */
/** @type {{ tier: string, model: string, at: number, prefixTokens: number } | null} */
let previousTurn = null;
/** @type {Record<string, unknown>[]} */
let turnReads = [];

const restore = installResolveStub({
    '../aiAgent': { resolveModelId: (/** @type {string} */ m) => m || 'global-default' },
    '../../stores/configStore': {
        getConfig: async (/** @type {string} */ key) => overrides[key] ?? (key === 'chat_model_tiers' ? ONE_MODEL_TIERS : null),
    },
    '../entitlements/userTiers': {
        getPermittedTierKeys: async () => new Set(Object.keys(ONE_MODEL_TIERS)),
        loadGroupTierRule: async () => ({
            user: { organizationId: 'south' },
            tierPermittedByGroups: (/** @type {string} */ id) => id !== 'custom:restricted',
        }),
    },
    '../llm/promptClassifier': {
        classifyWithLLM: async (/** @type {string} */ _m, /** @type {unknown} */ _t, /** @type {Record<string, unknown>} */ opts) => {
            classifierOpts.push(opts);
            return { tier: classifierTier, method: 'stub', reason: 'test' };
        },
    },
    '../../stores/usageStore': {
        getLastTurnTier: async (/** @type {Record<string, unknown>} */ args) => { turnReads.push(args); return previousTurn; },
    },
});
after(restore);

const { resolveAgentModel, resolveAgentModelWithTier } = require('./modelResolver');
const GLOBAL = { model: 'global-default' };

test('a declared tier is reported back, not re-derived from the model', async () => {
    const out = await resolveAgentModelWithTier('tier:thinking', 'hello', GLOBAL);
    assert.deepStrictEqual(out, { modelId: 'gemma-4-26b-a4b', tierKey: 'thinking' });
});

test('every declared tier keeps its own identity even though they share a model', async () => {
    for (const key of ['fast', 'thinking', 'pro']) {
        const out = await resolveAgentModelWithTier(`tier:${key}`, 'hello', GLOBAL);
        assert.strictEqual(out.tierKey, key, `tier:${key} resolved as ${out.tierKey}`);
    }
});

test('auto reports the tier the classifier actually picked', async () => {
    classifierTier = 'thinking';
    assert.strictEqual((await resolveAgentModelWithTier('tier:auto', 'analyse this', GLOBAL)).tierKey, 'thinking');
    classifierTier = 'fast';
    assert.strictEqual((await resolveAgentModelWithTier('tier:auto', 'hi', GLOBAL)).tierKey, 'fast');
});

test('auto falling back to the fast safety net says so', async () => {
    // The classifier named a tier that is not configured: the model comes from
    // `fast`, so the reported tier has to be `fast` too — naming the requested
    // tier would apply settings the run never used.
    classifierTier = 'writer';
    const out = await resolveAgentModelWithTier('tier:auto', 'write something', GLOBAL);
    assert.strictEqual(out.modelId, 'gemma-4-26b-a4b');
    assert.strictEqual(out.tierKey, 'fast');
    classifierTier = 'thinking';
});

test('an unconfigured declared tier reports no tier at all', async () => {
    // Falls through to the global default model; there are no tier settings to
    // apply, and null says exactly that.
    const out = await resolveAgentModelWithTier('tier:writer', 'hello', GLOBAL);
    assert.deepStrictEqual(out, { modelId: 'global-default', tierKey: null });
});

test('a non-tier model still resolves through auto', async () => {
    classifierTier = 'fast';
    const out = await resolveAgentModelWithTier('some-raw-model', 'hi', GLOBAL);
    assert.strictEqual(out.modelId, 'gemma-4-26b-a4b');
    assert.strictEqual(out.tierKey, 'fast');
    classifierTier = 'thinking';
});

test('resolveAgentModel keeps returning a bare string for its existing callers', async () => {
    const out = await resolveAgentModel('tier:thinking', 'hello', GLOBAL);
    assert.strictEqual(out, 'gemma-4-26b-a4b');
    assert.strictEqual(typeof out, 'string');
});

// ── Sticky `auto` in an agent conversation (core/llm/tierStickiness.mts) ──
// Agents carry the largest stable prompts (system prompt, tools, skills), so a
// change of model there writes the most cache again. Unattended runs that
// continue a conversation (mail triggers, Cowork) are held the same way.

test('auto in an agent conversation keeps its heavier tier while the cache is warm, and tells the classifier', async () => {
    classifierTier = 'fast';
    classifierOpts = [];
    turnReads = [];
    previousTurn = { tier: 'pro', model: 'gemma-4-26b-a4b', at: Date.now() - 60_000, prefixTokens: 25_000 };
    const out = await resolveAgentModelWithTier('tier:auto', 'ok', GLOBAL, { userId: 'u1', conversationId: 'conv-a' });
    assert.strictEqual(out.tierKey, 'pro');
    assert.deepStrictEqual(turnReads, [{ conversationId: 'conv-a', userId: 'u1' }]);
    assert.strictEqual(classifierOpts[0].previousTier, 'pro');
    previousTurn = null;
    classifierTier = 'thinking';
});

test('auto in an agent conversation moves down after the cache went cold', async () => {
    classifierTier = 'fast';
    previousTurn = { tier: 'pro', model: 'gemma-4-26b-a4b', at: Date.now() - 3_600_000, prefixTokens: 25_000 };
    const out = await resolveAgentModelWithTier('tier:auto', 'what time is it', GLOBAL, { userId: 'u1', conversationId: 'conv-a' });
    assert.strictEqual(out.tierKey, 'fast');
    previousTurn = null;
    classifierTier = 'thinking';
});

test('auto without a conversation (a first run) reads nothing', async () => {
    turnReads = [];
    previousTurn = { tier: 'pro', model: 'gemma-4-26b-a4b', at: Date.now(), prefixTokens: 25_000 };
    const out = await resolveAgentModelWithTier('tier:auto', 'analyse this', GLOBAL, { userId: 'u1' });
    assert.strictEqual(out.tierKey, 'thinking');
    assert.deepStrictEqual(turnReads, []);
    previousTurn = null;
});

test('an agent uses its own organisation tier and personal regional override on both paths', async () => {
    const config = { organizationId: 'north', userOrgId: 'south' };
    const custom = { id: 'custom:work', allowedTaskTypes: ['agent_chat'], modelId: 'local', serviceTier: 'fast', euModelId: 'regional', euServiceTier: 'default' };
    overrides.custom_chat_model_tiers_org_north = [custom];
    overrides.custom_chat_model_tiers_org_south = [{ ...custom, modelId: 'wrong-org' }];
    overrides.chat_model_tiers_eu = { fast: { modelId: 'regional', serviceTier: 'default' } };
    const deps = require('../llm/modelResolver');
    const { resolveGenerationSettings } = require('./chatWithAgentPrep');
    const { buildAdapterOptions } = require('./chatStream/adapterRoundSetup');
    const who = { userId: 'member', userOrgId: 'north' };
    try {
        for (const [tierKey, expectedModel, speed] of [
            ['custom:work', 'local', 'fast'], ['custom:work', 'regional', 'default'], ['fast', 'regional', 'default'],
        ]) {
            if (expectedModel === 'regional') overrides.user_eu_mode_member = true;
            const resolved = await resolveAgentModelWithTier('tier:' + tierKey, 'hello', config, who);
            assert.deepStrictEqual(resolved, { modelId: expectedModel, tierKey });
            const generation = await resolveGenerationSettings(resolved.modelId, { ...who, tierKey }, deps);
            assert.strictEqual(generation.serviceTier, speed);
            const tierSettings = await deps.getTierConfig(tierKey, who);
            const options = buildAdapterOptions(/** @type {any} */ ({
                modelToUse: resolved.modelId, agent: { model: 'tier:auto' }, messageMetadata: {}, tools: [], tierSettings,
            }), /** @type {any} */ ({ tierDefaults: () => deps.TIER_DEFAULTS }));
            assert.strictEqual(options.serviceTier, speed);
        }
        overrides.custom_chat_model_tiers_org_north = [
            { ...custom, allowedTaskTypes: ['direct_chat'] }, { ...custom, id: 'custom:restricted' },
        ];
        for (const name of ['work', 'restricted', 'missing']) {
            await assert.rejects(resolveAgentModelWithTier('tier:custom:' + name, 'hello', config, who), /not available/);
        }
    } finally {
        for (const key of Object.keys(overrides)) delete overrides[key];
    }
});
