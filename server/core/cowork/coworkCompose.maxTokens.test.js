// @typecheck strict
/**
 * How long a Cowork model turn may answer:
 *   - a conversation turn (a draft, a plan, a summary) gets the owner's tier
 *     cap as the admin set it, at least 8192 — not a fixed 1500;
 *   - the composer, whose answer is a short JSON spec, keeps its small cap.
 *
 * Run: node --test core/cowork/coworkCompose.maxTokens.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../testUtils/stubRequire');

/** @type {Array<{ maxTokens?: number }>} */
const sent = [];
let tierCap = 32768;

const restore = installResolveStub({
    '../llm/modelResolver': {
        resolveModelForTier: async () => 'claude-haiku-4-5',
        getTierConfig: async () => ({ maxTokens: tierCap }),
        TIER_DEFAULTS: { fast: { maxTokens: 16384 } },
    },
    '../aiAgent': {
        getProviderForModel: async () => ({ providerType: 'stub', url: 'http://stub', apiKey: 'k' }),
    },
    '../providers/index': {
        getAdapter: () => ({
            chat: async (/** @type {unknown} */ _k, /** @type {unknown} */ _u, /** @type {unknown} */ _m, /** @type {unknown} */ _msgs, /** @type {{ maxTokens?: number }} */ options) => {
                sent.push(options);
                return { content: '{"title":"T","prompt":"P","repeatInterval":"daily","timeOfDay":"08:00"}', usage: {} };
            },
        }),
    },
    './coworkShield': { applyCoworkShieldToInput: async () => {} },
    '../../stores/usageStore': { logUsage: async () => {} },
});

const { coworkTextTurn, composeCowork } = require('./coworkCompose');

test('a conversation turn gets the owner\'s tier cap, not 1500', async () => {
    sent.length = 0;
    tierCap = 32768;
    await coworkTextTurn({ tier: 'thinking', userId: 'u1', userOrgId: 'o1', source: 'cowork_conversation', messages: [{ role: 'user', content: 'Draft the mail.' }] });
    assert.strictEqual(sent[0].maxTokens, 32768);
});

test('a small tier cap is raised to 8192, within the model ceiling', async () => {
    sent.length = 0;
    tierCap = 2048;
    await coworkTextTurn({ tier: 'fast', userId: 'u1', userOrgId: 'o1', source: 'cowork_conversation', messages: [{ role: 'user', content: 'Draft the mail.' }] });
    assert.strictEqual(sent[0].maxTokens, 8192);
    tierCap = 200_000;
    await coworkTextTurn({ tier: 'fast', userId: 'u1', userOrgId: 'o1', source: 'cowork_conversation', messages: [{ role: 'user', content: 'Draft the mail.' }] });
    assert.strictEqual(sent[1].maxTokens, 64_000, 'held to the model ceiling');
});

test('the composer keeps its small cap', async () => {
    sent.length = 0;
    await composeCowork({ brief: 'Elke ochtend een groet.', userId: 'u1', userOrgId: 'o1' });
    assert.strictEqual(sent[0].maxTokens, 1500);
});

test.after(() => restore());
