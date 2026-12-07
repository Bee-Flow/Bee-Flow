// @typecheck strict
/**
 * The compose call itself is also usage: one LLM call per brief, which before this existed
 * threw away its response.usage. Pinned here: it goes through the same sink as every other
 * call (usageStore.logUsage) with the owner + org as attribution, and a failing log does not
 * push the spec to the fallback (bookkeeping is not a gatekeeper).
 *
 * Run: node --test --test-force-exit core/cowork/coworkCompose.usageLog.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../testUtils/stubRequire');

/** @type {Record<string, unknown>[]} */
const logged = [];
/** @type {Array<number | undefined>} */
const sentCaps = [];
let usageSinkDown = false;

const MODEL_REPLY = JSON.stringify({
    title: 'Goedemorgen-bericht',
    prompt: 'Schrijf een kort goedemorgenbericht.',
    repeatInterval: 'daily',
    daysOfWeek: null,
    timeOfDay: '08:00',
    runOnce: false,
    agentId: null,
    agentQuote: null,
});

const restore = installResolveStub({
    '../llm/modelResolver': {
        resolveModelForTier: async () => 'model-x',
        // The admin's tier setting: a Cowork conversation turn answers within it.
        getTierConfig: async () => ({ maxTokens: 32768 }),
        TIER_DEFAULTS: { fast: { maxTokens: 1500 } },
    },
    '../aiAgent': {
        getProviderForModel: async () => ({ providerType: 'stub', url: 'http://stub', apiKey: 'k' }),
    },
    '../providers/index': {
        getAdapter: () => ({
            chat: async (/** @type {unknown} */ _k, /** @type {unknown} */ _u, /** @type {unknown} */ _m, /** @type {unknown} */ _msgs, /** @type {{ maxTokens?: number }} */ options) => sentCaps.push(options.maxTokens) && ({
                content: MODEL_REPLY,
                usage: { prompt_tokens: 11, completion_tokens: 4 },
            }),
        }),
    },
    '../../stores/usageStore': {
        logUsage: async (/** @type {Record<string, unknown>} */ entry) => {
            if (usageSinkDown) throw new Error('usage sink down');
            logged.push(entry);
        },
    },
});

const { composeCowork } = require('./coworkCompose');

const flush = () => new Promise((r) => setImmediate(r));

test('de compose-call logt zijn verbruik onder eigenaar en org', async () => {
    logged.length = 0;
    usageSinkDown = false;

    const spec = await composeCowork({
        brief: 'Wens me elke ochtend een goede morgen.',
        userId: 'u1',
        userOrgId: 'org-eu',
    });
    await flush();

    assert.strictEqual(spec.composed, true, 'de modelroute is echt gelopen');
    assert.strictEqual(logged.length, 1, 'één usage-regel per compose-call');
    const entry = logged[0];
    assert.strictEqual(entry.user_id, 'u1');
    assert.strictEqual(entry.organization_id, 'org-eu');
    assert.strictEqual(entry.model, 'model-x');
    assert.strictEqual(entry.source, 'cowork_compose');
    assert.strictEqual(entry.prompt_tokens, 11);
    assert.strictEqual(entry.completion_tokens, 4);
    assert.strictEqual(entry.total_tokens, 15);
    assert.ok(Number(entry.duration_ms) >= 0);
});

test('een falende usage-log duwt de spec niet naar de fallback', async () => {
    logged.length = 0;
    usageSinkDown = true;

    const spec = await composeCowork({
        brief: 'Wens me elke ochtend een goede morgen.',
        userId: 'u1',
        userOrgId: 'org-eu',
    });
    await flush();

    assert.strictEqual(logged.length, 0);
    assert.strictEqual(spec.composed, true, 'de gecomponeerde spec blijft staan');
    assert.strictEqual(spec.repeatInterval, 'daily', 'de spec komt uit het model, niet uit de fallback');
});

test.after(() => restore());

test('a Cowork conversation turn answers within the tier cap the admin set; the composer keeps 1500', async () => {
    sentCaps.length = 0;
    usageSinkDown = false;
    const { coworkTextTurn } = require('./coworkCompose');
    await coworkTextTurn({ tier: 'thinking', userId: 'u1', userOrgId: 'o1', source: 'cowork_conversation', messages: [{ role: 'user', content: 'Draft the mail.' }] });
    await composeCowork({ brief: 'Wens me elke ochtend een goede morgen.', userId: 'u1', userOrgId: 'o1' });
    assert.deepStrictEqual(sentCaps, [32768, 1500]);
});
