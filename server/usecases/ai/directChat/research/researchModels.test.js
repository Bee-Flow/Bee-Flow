/**
 * The model of each role of an Investigate run (./researchModels.mts): down the ladder past tiers the groups refuse
 * or that have no model, never above what the person may use, once per run.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchModels.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveRoleModel, tierLadder, canonicalTier, TURN_MODEL } = require('./researchModels.mts');
const { fakeTurn, startRun } = require('../../../../testUtils/researchTurn.testkit');

/** Deps: `refused` tiers are refused by the groups; every provider lookup is counted. */
function deps(refused = []) {
    const lookups = [];
    return {
        lookups,
        turnTierRefusal: async ({ tier }) => (refused.includes(tier) ? { code: 'tier_not_permitted' } : null),
        resolveModelProvider: async (modelId) => { lookups.push(modelId); return { config: { id: modelId }, adapter: { name: modelId }, apiKey: 'k', apiUrl: '' }; },
    };
}

function setup(tiers) {
    const turn = fakeTurn(tiers ? { tiers } : {});
    return { turn, run: startRun(turn) };
}

test('the ladder walks down; pro and smart are aliases', () => {
    assert.deepEqual(tierLadder('deep_thinking'), ['deep_thinking', 'thinking', TURN_MODEL, 'fast']);
    assert.deepEqual(tierLadder('pro'), ['deep_thinking', 'thinking', TURN_MODEL, 'fast']);
    assert.deepEqual(tierLadder('thinking'), ['thinking', TURN_MODEL, 'fast']);
    assert.deepEqual(tierLadder('fast'), ['fast', TURN_MODEL]);
    assert.deepEqual(tierLadder('custom:legal'), ['custom:legal', TURN_MODEL, 'fast']);
    assert.equal(canonicalTier('smart'), 'thinking');
});

test('an unavailable GreenPT role cannot fall through to a different tier or the turn model', async t => {
    const modelId = 'greenpt/glm-5.4';
    const { turn, run } = setup({ pro: { modelId }, thinking: { modelId: 'm-thinking' }, swarm: { modelId: 'm-swarm' } });
    t.after(() => run.release());
    const d = deps();
    d.resolveModelProvider = async id => { d.lookups.push(id); throw new Error('no provider'); };
    await assert.rejects(resolveRoleModel(turn, run, 'deep_thinking', d), /unavailable on GreenPT EU/);
    assert.deepEqual(d.lookups, [modelId]);
});

test('deep thinking refused by the groups gives thinking', async () => {
    const { turn, run } = setup();
    const m = await resolveRoleModel(turn, run, 'deep_thinking', deps(['deep_thinking', 'pro']));
    assert.equal(m.tier, 'thinking');
    assert.equal(m.modelId, 'm-thinking');
    assert.ok(m.options.maxTokens > 0, 'the tier\'s own options');
    run.release();
});

test('thinking without a model gives the turn\'s own (Investigate) model', async () => {
    const { turn, run } = setup({ fast: { modelId: 'm-fast' }, swarm: { modelId: 'm-swarm' } });
    const d = deps();
    const m = await resolveRoleModel(turn, run, 'thinking', d);
    assert.equal(m.tier, 'swarm');
    assert.equal(m.modelId, 'm-swarm');
    assert.deepEqual(d.lookups, [], 'the turn\'s model needs no lookup');
    run.release();
});

test('everything refused gives the turn\'s model', async () => {
    const { turn, run } = setup();
    const m = await resolveRoleModel(turn, run, 'fast', deps(['fast', 'thinking', 'deep_thinking']));
    assert.equal(m.modelId, 'm-swarm');
    assert.equal(m.tier, 'swarm');
    run.release();
});

test('a deep thinking model stored as pro is found, with the pro row\'s options and key', async () => {
    const { turn, run } = setup({ pro: { modelId: 'm-pro' }, swarm: { modelId: 'm-swarm' } });
    const m = await resolveRoleModel(turn, run, 'deep_thinking', deps());
    assert.equal(m.modelId, 'm-pro');
    assert.equal(m.tier, 'pro', 'the key the admin page stores, for the options and the usage row');
    assert.equal(m.options.reasoningEffort, 'low', 'the pro defaults a normal chat on Deep Thinking sends');
    run.release();
});

test('the pro row the admin page edits wins over a stale deep_thinking row', async () => {
    const { turn, run } = setup({ pro: { modelId: 'm-pro' }, deep_thinking: { modelId: 'm-old' }, swarm: { modelId: 'm-swarm' } });
    const m = await resolveRoleModel(turn, run, 'deep_thinking', deps());
    assert.equal(m.modelId, 'm-pro');
    run.release();
});

/** Routing facts: providers whose config says `external`, an EU tier map, images in the turn. */
function facts({ eu = null, needsVision = false, fail = false } = {}) {
    return async () => {
        if (fail) throw new Error('config store down');
        return { isExternal: (config) => Boolean(config && config.external), euTiers: eu, needsVision };
    };
}

/** Deps whose providers are external for `external` model ids, and read images only for `vision` ones. */
function routedDeps({ external = [], vision = [], refused = [] } = {}, routing = facts()) {
    const d = deps(refused);
    d.resolveModelProvider = async (modelId) => {
        d.lookups.push(modelId);
        return { config: { external: external.includes(modelId) }, adapter: { supportsVision: (id) => vision.includes(id) }, apiKey: 'k', apiUrl: '' };
    };
    d.routingFacts = routing;
    return d;
}

test('a local Investigate model never hands the text to a cloud model of another tier', async () => {
    const { turn, run } = setup();
    const d = routedDeps({ external: ['m-fast', 'm-thinking'] });
    const fast = await resolveRoleModel(turn, run, 'fast', d);
    assert.equal(fast.modelId, 'm-swarm', 'the turn\'s own (local) model');
    const deep = await resolveRoleModel(turn, run, 'deep_thinking', d);
    assert.equal(deep.modelId, 'm-deep', 'a local model of the wanted tier is fine');
    run.release();
});

test('a cloud Investigate model may use cloud models of the other tiers (the scan ran for an external model)', async () => {
    const { turn, run } = setup();
    turn.config = { providerType: 'test', external: true };
    run.turnModel.config = turn.config;
    const m = await resolveRoleModel(turn, run, 'fast', routedDeps({ external: ['m-fast'] }));
    assert.equal(m.modelId, 'm-fast');
    run.release();
});

test('EU mode with an EU model for Investigate: only tiers with an EU model of their own', async () => {
    const { turn, run } = setup();
    const d = routedDeps({}, facts({ eu: { swarm: { modelId: 'm-swarm' }, thinking: { modelId: 'm-thinking' } } }));
    assert.equal((await resolveRoleModel(turn, run, 'fast', d)).modelId, 'm-swarm', 'fast has no EU model');
    assert.equal((await resolveRoleModel(turn, run, 'thinking', d)).modelId, 'm-thinking');
    run.release();
});

test('EU mode without an EU model for Investigate itself: the other tiers are not held back', async () => {
    const { turn, run } = setup();
    const m = await resolveRoleModel(turn, run, 'fast', routedDeps({}, facts({ eu: { thinking: { modelId: 'm-thinking' } } })));
    assert.equal(m.modelId, 'm-fast');
    run.release();
});

test('images in the turn: a role model that cannot read them is skipped', async () => {
    const { turn, run } = setup();
    const d = routedDeps({ vision: ['m-thinking'] }, facts({ needsVision: true }));
    assert.equal((await resolveRoleModel(turn, run, 'fast', d)).modelId, 'm-swarm');
    assert.equal((await resolveRoleModel(turn, run, 'thinking', d)).modelId, 'm-thinking');
    run.release();
});

test('routing facts that cannot be read leave every role on the turn\'s own model', async () => {
    const { turn, run } = setup();
    const m = await resolveRoleModel(turn, run, 'thinking', routedDeps({}, facts({ fail: true })));
    assert.equal(m.modelId, 'm-swarm');
    run.release();
});

test('each tier is resolved once per run; the same model as the turn reuses its adapter', async () => {
    const { turn, run } = setup({ fast: { modelId: 'm-swarm' }, thinking: { modelId: 'm-thinking' }, swarm: { modelId: 'm-swarm' } });
    const d = deps();
    const a = await resolveRoleModel(turn, run, 'thinking', d);
    const b = await resolveRoleModel(turn, run, 'smart', d);
    assert.equal(a, b);
    assert.deepEqual(d.lookups, ['m-thinking']);
    const fast = await resolveRoleModel(turn, run, 'fast', d);
    assert.equal(fast.adapter, turn.adapter);
    assert.equal(fast.tier, 'fast');
    assert.deepEqual(d.lookups, ['m-thinking']);
    run.release();
});

test('a model without a provider falls to the next tier', async () => {
    const { turn, run } = setup();
    const d = deps();
    d.resolveModelProvider = async (modelId) => { if (modelId === 'm-deep') throw new Error('no provider'); return { config: {}, adapter: {}, apiKey: '', apiUrl: '' }; };
    const m = await resolveRoleModel(turn, run, 'deep_thinking', d);
    assert.equal(m.tier, 'thinking');
    run.release();
});
