// @typecheck
/**
 * Direct chat: the tier a turn runs on is measured against the person's
 * groups (./turnSetup.js → core/llm/resolveTurnModel.js), the Investigate
 * tier (`swarm`) included.
 *
 * A member whose group may only use `fast` POSTed `modelTier: "pro"` and the
 * turn ran on Deep Thinking. Pinned:
 *
 *   - no tier runs on the fast model, as before;
 *   - a request naming the retired Flow tier (`standard`, an older client)
 *     is accepted and runs on thinking, measured as thinking;
 *   - a tier the groups leave out is a JSON 403 `tier_not_permitted` before
 *     any model is resolved;
 *   - `auto` only classifies over the tiers the groups allow (plus fast);
 *   - Investigate with its beta but outside the groups is refused the same way;
 *   - Investigate is checked against the chat AND its own subscription limit,
 *     and an attached image does not swap it to the vision tier.
 *
 * Run: cd server && node --test routes/ai/directChat/turnSetup.tiers.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { installResolveStub } = require('../../../testUtils/stubRequire');
const { makeSwaps } = require('../../../testUtils/swaps');

const fx = { models: [], groups: [], betas: false, classifierPools: [], noProvider: false, limitChecks: [], limitError: null };

const TIERS = {
    fast: { modelId: 'model-fast' },
    thinking: { modelId: 'model-thinking' },
    pro: { modelId: 'model-pro' },
    swarm: { modelId: 'model-swarm' },
};

const restoreStubs = installResolveStub({
    '../../../core/aiAgent': {
        getAIConfig: async () => fx.defaultConfig,
        getProviderForModel: async (modelId) => {
            if (fx.noProvider) throw new Error(`Model ${modelId} not found in any configured provider`);
            fx.models.push(modelId);
            return { providerType: 'test', url: '', apiKey: 'k' };
        },
    },
    './inputShield': { resolveTurnShield: async (_req, { userOrgId }) => {
        assert.equal(userOrgId, 'org-1');
        return { orgShield: fx.shield };
    } },
    '../../../core/providers': { getAdapter: () => ({ name: 'test' }) },
    '../../../stores/agentStore': { getConversationOwnerId: async () => null },
    '../../../core/entitlements/limits': {
        checkSubscriptionLimits: async (_org, type) => { fx.limitChecks.push(type); return type === fx.limitError ? `over the ${type} limit` : null; },
        resolveOrgId: async () => 'org-1',
    },
    '../../../services/orgHealth': { problem: () => {} },
    '../../../auth': { resolveUserOrgIds: async () => new Set(['org-1']) },
    '../../../core/llm/modelResolver': {
        getUserTierMap: async () => ({ ...TIERS }),
        resolveEffectiveOrgId: async () => 'org-1',
        resolveModelForTier: async () => 'model-swarm',
    },
    '../../../core/entitlements/betaFeatures': { userHasBetaFeature: async () => fx.betas },
});
after(restoreStubs);

// The person's groups, read by the real rule (core/entitlements/userTiers).
const userStore = require('../../../stores/userStore');
const promptClassifier = require('../../../core/llm/promptClassifier');
const { swap, restore } = makeSwaps();
swap(userStore, 'getUser', async (id) => ({ id, groups: fx.groups.map(g => g.id) }));
swap(userStore, 'getAllGroups', async () => fx.groups);
swap(promptClassifier, 'classifyWithLLM', async (_m, pool) => {
    fx.classifierPools.push(Object.keys(pool).sort());
    return { tier: 'thinking', method: 'classifier', reason: 'test' };
});
after(restore);

const { resolveTurnSetup } = require('./turnSetup');

function fakeRes() {
    return {
        statusCode: 200, headersSent: false, body: null, writableEnded: false, chunks: [],
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; this.headersSent = true; return this; },
        writeHead(c) { this.statusCode = c; this.headersSent = true; },
        write(chunk) { this.chunks.push(chunk); },
        end() { this.writableEnded = true; },
        on() {},
    };
}

/** The SSE events written to a fake response, in order. */
function eventsOf(res) {
    return res.chunks.join('').split('\n\n').filter(Boolean).map((frame) => {
        const event = /^event: (.*)$/m.exec(frame)?.[1];
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        return { event, data: data ? JSON.parse(data) : null };
    });
}

beforeEach(() => {
    fx.defaultConfig = { model: 'model-default' };
    fx.models = [];
    fx.shield = null;
    fx.groups = [];
    fx.betas = false;
    fx.classifierPools = [];
    fx.noProvider = false;
    fx.limitChecks = [];
    fx.limitError = null;
});

const allow = (...allowedTiers) => { fx.groups = [{ id: 'g1', allowedTiers }]; };

async function turn(modelTier, attachments = []) {
    const res = fakeRes();
    const req = { session: { user: { id: 'u1', organizationId: 'org-1' } }, body: {} };
    const setup = await resolveTurnSetup({ req, res, userId: 'u1', message: 'hello', modelTier, conversationId: null, attachments });
    return { res, setup };
}

test('search receives the same resolved policy as the rest of the turn', async () => {
    fx.shield = { enabled: true, disableSearchOnUpload: true, webSearchGuardPiiCategories: ['email'] };
    const { setup } = await turn('fast');
    assert.equal(setup.disableSearchOnUpload, true);
    assert.deepEqual(setup.webSearchGuardPiiCategories, ['email']);
});

test('no tier runs on the fast model without asking the groups', async () => {
    allow('pro');
    const { res, setup } = await turn(undefined);
    assert.equal(res.statusCode, 200);
    assert.ok(setup.sse, 'the stream is open and handed to the turn');
    assert.equal(setup.resolvedTier, 'fast');
    assert.deepEqual(fx.models, ['model-fast']);
});

test('a request naming the retired Flow tier runs on thinking', async () => {
    allow('fast', 'thinking');
    const { res, setup } = await turn('standard');
    assert.equal(res.statusCode, 200);
    assert.equal(setup.resolvedTier, 'thinking');
    assert.equal(setup.modelId, 'model-thinking');
});

test('a fast-only member naming pro is refused before any model is resolved (the leak)', async () => {
    allow('fast');
    const { res, setup } = await turn('pro');
    assert.equal(setup, null, 'an early exit returns nothing to run');
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.body, { error: 'Tier "pro" is not available on your account.', code: 'tier_not_permitted' });
    assert.deepEqual(fx.models, []);
});

test('the retired Flow tier is measured as thinking: a group without thinking refuses it', async () => {
    allow('fast');
    const { res } = await turn('standard');
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'tier_not_permitted');
    assert.deepEqual(fx.models, []);
    allow('fast', 'standard');
    assert.equal((await turn('standard')).setup.modelId, 'model-thinking', 'a group that still lists standard allows thinking');
});

test('a tier the groups allow, or a person in no group, runs on its model', async () => {
    allow('fast', 'pro');
    assert.equal((await turn('pro')).setup.modelId, 'model-pro');
    fx.groups = [];
    assert.equal((await turn('pro')).setup.modelId, 'model-pro');
});

test('auto classifies only over the tiers the groups allow, plus fast', async () => {
    allow('auto', 'thinking');
    const { setup } = await turn('auto');
    assert.equal(setup.resolvedTier, 'thinking');
    assert.deepEqual(fx.classifierPools, [['fast', 'thinking']]);
    fx.groups = [];
    await turn('auto');
    assert.deepEqual(fx.classifierPools[1], ['fast', 'pro', 'thinking'], 'unrestricted: every configured tier (no swarm, no custom)');
});

test('auto in a conversation keeps the tier its previous turn ran on while the cache is warm', async () => {
    const usageStore = require('../../../stores/usageStore');
    const reads = [];
    const sw = makeSwaps();
    sw.swap(usageStore, 'getLastTurnTier', async (args) => {
        reads.push(args);
        return { tier: 'pro', model: 'model-pro', at: Date.now() - 60_000, prefixTokens: 20_000 };
    });
    try {
        const res = fakeRes();
        const req = { session: { user: { id: 'u1', organizationId: 'org-1' } }, body: {} };
        const setup = await resolveTurnSetup({ req, res, userId: 'u1', message: 'and now for France', modelTier: 'auto', conversationId: 'conv-9', attachments: [] });
        assert.equal(setup.resolvedTier, 'pro', 'the classifier said thinking; the warm pro conversation stays on pro');
        assert.equal(setup.modelId, 'model-pro');
        assert.deepEqual(reads, [{ conversationId: 'conv-9', userId: 'u1' }]);
    } finally {
        sw.restore();
    }
});

test('auto opens the stream before classifying and names the step', async () => {
    fx.groups = [];
    const order = [];
    swap(promptClassifier, 'classifyWithLLM', async () => {
        order.push(`classify (stream open: ${eventsOf(res).length > 0 || res.headersSent})`);
        return { tier: 'thinking', method: 'classifier', reason: 'test' };
    });
    const res = fakeRes();
    const req = { session: { user: { id: 'u1', organizationId: 'org-1' } }, body: {} };
    const setup = await resolveTurnSetup({ req, res, userId: 'u1', message: 'hello', modelTier: 'auto', conversationId: null, attachments: [] });
    assert.deepEqual(order, ['classify (stream open: true)']);
    const phases = eventsOf(res).filter(e => e.event === 'phase').map(e => `${e.data.stage}:${e.data.status}`);
    assert.deepEqual(phases, ['tier_classify:start', 'tier_classify:end']);
    assert.equal(setup.resolvedTier, 'thinking');
    swap(promptClassifier, 'classifyWithLLM', async (_m, pool) => {
        fx.classifierPools.push(Object.keys(pool).sort());
        return { tier: 'thinking', method: 'classifier', reason: 'test' };
    });
});

test('a model no provider serves ends the open stream with an error event, not a thrown 400', async () => {
    fx.noProvider = true;
    const { res, setup } = await turn(undefined);
    assert.equal(setup, null);
    assert.equal(res.statusCode, 200);
    assert.equal(res.writableEnded, true);
    const err = eventsOf(res).find(e => e.event === 'error');
    assert.equal(err?.data?.code, 'provider_unavailable');
});

test('a GreenPT default with no selected model cannot fall back to Mistral', async t => {
    const saved = TIERS.fast;
    t.after(() => { TIERS.fast = saved; });
    TIERS.fast = { modelId: '' };
    fx.defaultConfig = { providerType: 'greenpt', model: '' };
    const { res, setup } = await turn('fast');
    assert.equal(setup, null);
    assert.equal(eventsOf(res).find(e => e.event === 'error')?.data?.code, 'provider_unavailable');
    assert.deepEqual(fx.models, []);
});

test('Investigate with its beta but outside the groups is refused', async () => {
    fx.betas = true;
    allow('fast');
    const { res, setup } = await turn('swarm');
    assert.equal(setup, null);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'tier_not_permitted');
    assert.deepEqual(fx.models, [], 'no model resolved');
});

test('Investigate is checked against the chat limit and then its own', async () => {
    allow('fast', 'swarm');
    const { setup } = await turn('swarm');
    assert.equal(setup.resolvedTier, 'swarm');
    assert.deepEqual(fx.limitChecks, ['chat', 'swarm']);
    fx.limitChecks = [];
    await turn('fast');
    assert.deepEqual(fx.limitChecks, ['chat'], 'another tier only checks the chat limit');
});

test('Investigate over its own limit ends the stream with that error', async () => {
    allow('fast', 'swarm');
    fx.limitError = 'swarm';
    const { res, setup } = await turn('swarm');
    assert.equal(setup, null);
    const err = eventsOf(res).find(e => e.event === 'error');
    assert.equal(err?.data?.error, 'over the swarm limit');
});

test('an attached image does not swap Investigate to the vision tier', async () => {
    allow('fast', 'swarm', 'vision');
    TIERS.vision = { modelId: 'model-vision' };
    try {
        const image = [{ name: 'a.png', type: 'image/png' }];
        const { setup } = await turn('swarm', image);
        assert.equal(setup.resolvedTier, 'swarm');
        assert.deepEqual(fx.models, ['model-swarm']);
        const fast = await turn('fast', image);
        assert.equal(fast.setup.resolvedTier, 'vision', 'other tiers still swap');
    } finally {
        delete TIERS.vision;
    }
});
