// @typecheck
/**
 * DB-free tests for modelResolver.getUserTierMap (H6 adoption lock).
 *
 * directChat's inline tier-merge block was replaced by getUserTierMap — these
 * tests pin the merge contract both relied on: base tiers pass through, org
 * custom tiers beat global ones on id collision, custom:true is stamped, EU
 * mode swaps euModelId, and a configStore failure degrades to base tiers.
 */

const test = require('node:test');
const assert = require('node:assert');

const { useConfigRows } = require('../../testUtils/configRows');

// The real configStore; its table is config.rows, the keys it was asked for are config.reads.
const config = useConfigRows();

const { getUserTierMap, getTierConfig } = require('./modelResolver');

test.after(config.restore);
test.beforeEach(config.reset);

const BASE = {
    fast: { modelId: 'm-fast', label: 'Fast' },
    smart: { modelId: 'm-smart', euModelId: 'm-smart-eu', label: 'Smart' },
};

test('base tiers pass through when no custom tiers are configured', async () => {
    config.rows['chat_model_tiers'] = structuredClone(BASE);
    const tiers = await getUserTierMap({ userOrgId: null, userId: 'u1' });
    assert.strictEqual(tiers.fast.modelId, 'm-fast');
    assert.strictEqual(tiers.smart.modelId, 'm-smart');
    assert.strictEqual('custom:a' in tiers, false);
});

test('org custom tier beats global on id collision; custom:true stamped', async () => {
    config.rows['chat_model_tiers'] = structuredClone(BASE);
    config.rows['custom_chat_model_tiers'] = [
        { id: 'custom:a', modelId: 'g-a', label: 'Global A', maxTokens: 1000 },
        { id: 'custom:b', modelId: 'g-b', label: 'Global B' },
    ];
    config.rows['custom_chat_model_tiers_org_org1'] = [
        { id: 'custom:a', modelId: 'o-a', label: 'Org A', temperature: 0.2 },
    ];
    const tiers = await getUserTierMap({ userOrgId: 'org1', userId: 'u1' });
    assert.strictEqual(tiers['custom:a'].modelId, 'o-a', 'org overrides global on collision');
    assert.strictEqual(tiers['custom:a'].label, 'Org A');
    assert.strictEqual(tiers['custom:a'].custom, true);
    assert.strictEqual(tiers['custom:b'].modelId, 'g-b');
    assert.strictEqual(tiers['custom:b'].custom, true);
    assert.strictEqual(tiers.fast.modelId, 'm-fast', 'base tiers intact');
});

test('EU mode (org shield) swaps euModelId on custom tiers', async () => {
    config.rows['chat_model_tiers'] = structuredClone(BASE);
    config.rows['org_privacy_shield_org1'] = { enabled: true, euModeEnabled: true };
    config.rows['custom_chat_model_tiers'] = [
        { id: 'custom:b', modelId: 'g-b', euModelId: 'g-b-eu' },
        { id: 'custom:c', modelId: 'g-c' }, // no euModelId → keeps modelId
    ];
    const tiers = await getUserTierMap({ userOrgId: 'org1', userId: 'u1' });
    assert.strictEqual(tiers['custom:b'].modelId, 'g-b-eu');
    assert.strictEqual(tiers['custom:c'].modelId, 'g-c');
});

test('no userOrgId → the org-scoped custom-tier key is never fetched', async () => {
    config.rows['chat_model_tiers'] = structuredClone(BASE);
    config.rows['custom_chat_model_tiers'] = [{ id: 'custom:a', modelId: 'g-a' }];
    await getUserTierMap({ userOrgId: null, userId: 'u1' });
    assert.ok(!config.reads.some(k => k.startsWith('custom_chat_model_tiers_org_')));
});

test('configStore failure inside the merge degrades to base tiers', async () => {
    config.rows['chat_model_tiers'] = structuredClone(BASE);
    config.failOn('custom_chat_model_tiers');
    const tiers = await getUserTierMap({ userOrgId: 'org1', userId: 'u1' });
    assert.strictEqual(tiers.fast.modelId, 'm-fast');
    assert.ok(!Object.keys(tiers).some(k => k.startsWith('custom:')));
});

test('non-array custom configs are tolerated', async () => {
    config.rows['chat_model_tiers'] = structuredClone(BASE);
    config.rows['custom_chat_model_tiers'] = { not: 'an array' };
    config.rows['custom_chat_model_tiers_org_org1'] = 'nope';
    const tiers = await getUserTierMap({ userOrgId: 'org1', userId: 'u1' });
    assert.strictEqual(tiers.fast.modelId, 'm-fast');
    assert.ok(!Object.keys(tiers).some(k => k.startsWith('custom:')));
});

// ─── Mistral in the tier system ──────────────────────────────────────────────
// Small 4 / Medium 3.5 reason only when asked, and the switch is none/high.
// What each tier asks for must land on the right side of it — the fast tier
// on `none` (the generic 'medium' default would map to `high`, the slowest
// setting there is), the thinking tiers on a value that maps to `high`.

test('Mistral: the fast tier on a reasoning model asks for none', async () => {
    config.rows['chat_model_tiers'] = { fast: { modelId: 'mistral-small-latest' } };
    const cfg = await getTierConfig('fast');
    assert.strictEqual(cfg.reasoningEffort, 'none');
});

test('Mistral: the thinking tiers ask for a value that maps to high', async () => {
    const { normalizeMistralEffort } = require('../providers/mistralModels');
    config.rows['chat_model_tiers'] = {
        thinking: { modelId: 'mistral-small-latest' },
        deep_thinking: { modelId: 'mistral-medium-latest' },
    };
    const thinking = await getTierConfig('thinking');
    const deep = await getTierConfig('deep_thinking');
    assert.strictEqual(normalizeMistralEffort(thinking.modelId, thinking.reasoningEffort), 'high');
    assert.strictEqual(normalizeMistralEffort(deep.modelId, deep.reasoningEffort), 'high');
});

test('Mistral: an admin-chosen effort is kept, and a model without the switch is left alone', async () => {
    config.rows['chat_model_tiers'] = {
        fast: { modelId: 'mistral-small-latest', reasoningEffort: 'high' },
        writer: { modelId: 'mistral-large-latest' },
    };
    assert.strictEqual((await getTierConfig('fast')).reasoningEffort, 'high');
    // Large 3 is not a reasoning model: no summary switched on for it.
    assert.notStrictEqual((await getTierConfig('writer')).reasoningSummary, true);
});

// ─── Open-weight models (self-hosted, Scaleway, IONOS) ───────────────────────
// Qwen3, GLM, DeepSeek-V3.x, Gemma 4 and Nemotron only switch thinking on or
// off, so the generic 'medium' is full thinking there. The fast tier asks for
// the cheapest level the family has: off for on/off families, 'low' for a
// family that grades its effort (gpt-oss).

test('open weights: the fast tier switches thinking off on an on/off family', async () => {
    for (const modelId of ['qwen3:30b-a3b', 'Qwen/Qwen3-30B-A3B', 'glm-4.6', 'gemma4:27b', 'deepseek-v3.1', 'nvidia/NVIDIA-Nemotron-Nano-9B-v2']) {
        config.rows['chat_model_tiers'] = { fast: { modelId } };
        assert.strictEqual((await getTierConfig('fast')).reasoningEffort, 'none', modelId);
    }
});

test('open weights: the fast tier asks a graded family for low, not medium', async () => {
    config.rows['chat_model_tiers'] = { fast: { modelId: 'gpt-oss:20b' }, swarm: { modelId: 'openai/gpt-oss-120b' } };
    assert.strictEqual((await getTierConfig('fast')).reasoningEffort, 'low');
    // Investigate is not a fast tier: its writer weighs sources, so it keeps its own medium default.
    assert.strictEqual((await getTierConfig('swarm')).reasoningEffort, 'medium');
});

test('open weights: a family that always thinks keeps the default on the fast tier', async () => {
    config.rows['chat_model_tiers'] = { fast: { modelId: 'deepseek-r1:32b' } };
    assert.strictEqual((await getTierConfig('fast')).reasoningEffort, 'medium', 'R1 has no off switch');
});

test('Scaleway and IONOS: the fast tier answers from the catalog vocabulary', async () => {
    const scw = require('../providers/scalewayModels');
    const ionos = require('../providers/ionosModels');
    for (const id of ['glm-5.2', 'qwen3.6-35b-a3b', 'gpt-oss-120b', 'deepseek-v4-flash-0731']) scw.registerScalewayModel(id);
    try {
        const expect = { 'glm-5.2': 'none', 'qwen3.6-35b-a3b': 'none', 'gpt-oss-120b': 'low', 'deepseek-v4-flash-0731': 'none' };
        for (const [modelId, effort] of Object.entries(expect)) {
            config.rows['chat_model_tiers'] = { fast: { modelId } };
            const got = (await getTierConfig('fast')).reasoningEffort;
            assert.strictEqual(got, effort, modelId);
            assert.strictEqual(scw.normalizeReasoningEffort(modelId, got), effort, `${modelId}: Scaleway accepts it`);
        }
    } finally {
        scw._resetScalewayModelRegistry();
    }
    ionos.registerIonosModel('openai/gpt-oss-120b');
    try {
        config.rows['chat_model_tiers'] = { fast: { modelId: 'openai/gpt-oss-120b' } };
        const got = (await getTierConfig('fast')).reasoningEffort;
        assert.strictEqual(got, 'low');
        assert.strictEqual(ionos.normalizeReasoningEffort('openai/gpt-oss-120b', got), 'low');
    } finally {
        ionos._resetIonosModelRegistry();
    }
});

// ─── The retired Flow tier ───────────────────────────────────────────────────
// `standard` was the Flow tier. A stored choice of it (a person's picker, an
// agent's `tier:standard`, an automation step) now runs on thinking, and a
// stored tier row for it is neither offered nor resolved. The row itself stays
// in the database.

test('retired tier: a stored `standard` choice resolves to the thinking tier', async () => {
    const { resolveModelForTier, canonicalTierName, normalizeTierModel } = require('./modelResolver');
    config.rows['chat_model_tiers'] = {
        fast: { modelId: 'm-fast' },
        thinking: { modelId: 'm-thinking' },
        standard: { modelId: 'm-flow' },
    };
    assert.strictEqual(canonicalTierName('standard'), 'thinking');
    assert.strictEqual(normalizeTierModel('tier:standard'), 'tier:thinking');
    assert.strictEqual((await getTierConfig('standard')).modelId, 'm-thinking');
    assert.strictEqual(await resolveModelForTier('tier:standard'), 'm-thinking');
});

test('retired tier: a stored `standard` row is not offered in the tier map', async () => {
    config.rows['chat_model_tiers'] = { fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-thinking' }, standard: { modelId: 'm-flow' } };
    const tiers = await getUserTierMap({ userOrgId: null, userId: 'u1' });
    assert.strictEqual('standard' in tiers, false);
    assert.strictEqual(tiers.thinking.modelId, 'm-thinking');
});

test('EU replacements never inherit a paid speed from the global model', async () => {
    const who = { userOrgId: 'org1', userId: 'u1' };
    config.rows.org_privacy_shield_org1 = { enabled: true, euModeEnabled: true };
    config.rows.chat_model_tiers = { fast: { modelId: 'shared', serviceTier: 'fast' } };
    config.rows.chat_model_tiers_eu = { fast: { modelId: 'shared' } };
    config.rows.custom_chat_model_tiers = [
        { id: 'custom:a', modelId: 'a', serviceTier: 'ultrafast', euModelId: 'eu' },
        { id: 'custom:b', modelId: 'b', serviceTier: 'fast', euModelId: 'eu', euServiceTier: 'default' },
    ];
    const tiers = await getUserTierMap(who);
    assert.strictEqual(tiers.fast.serviceTier, undefined);
    assert.strictEqual(tiers['custom:a'].serviceTier, undefined);
    assert.strictEqual(tiers['custom:b'].serviceTier, 'default');
    assert.strictEqual((await getTierConfig('custom:b', who)).serviceTier, 'default');
    assert.strictEqual((await getTierConfig('custom:a')).serviceTier, 'ultrafast');
    assert.strictEqual((await getUserTierMap()).fast.serviceTier, 'fast');
});
