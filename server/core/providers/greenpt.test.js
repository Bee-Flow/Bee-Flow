// @typecheck strict
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
delete process.env.REDIS_URL; // This fixture has no Redis. The shared client otherwise retries indefinitely.
const { useConfigRows } = require('../../testUtils/configRows');
const { loadPricing } = require('../../testUtils/pricingFeed');
const config = useConfigRows();
const { getAdapter, greenptAdapter: adapter } = require('./index');
const { getModelCost, getModelCostsForConfig, rateUsage } = require('../llm/modelCosts');
const { getModelPricingDetail } = require('../llm/pricingService');
const { registerLocalModel, _resetLocalModelRegistry } = require('./localModels');
const { usageLogFields, createUsageAccumulator } = require('./usageNormalizer');
const { classifyProvider } = require('./classification');
const { priceGreenptModels } = require('./greenptModels.mts');

const EU = 'https://api.greenpt.ai/v1';
const US = 'https://api.us.greenpt.ai/v1';
const offers = [
    { id: 'deepseek-v4.1-flash-1214', pricing: { promptToken: 0.34, cachedPromptToken: 0.07, completionToken: 1.34 } },
    { id: 'glm-5.4', pricing: { promptToken: 1.25, cachedPromptToken: 0.25, completionToken: 4.5 } },
];
const other = { input: 9, cacheRead: 2, output: 19 };
const usage = { prompt_tokens: 1000, prompt_tokens_details: { cached_tokens: 700 }, completion_tokens: 30 };
test.before(() => loadPricing(Object.fromEntries(offers.map(({ id }) => [id, other]))));
test.after(config.restore);
test.afterEach(_resetLocalModelRegistry);

/** @param {import('node:test').TestContext} t */
function fixture(t, { models = offers.map(({ id }) => ({ id })), prices = offers, status = 200, priceStatus = 200, chatStatus = 200 } = {}) {
    /** @type {Array<{ url: string, init: RequestInit }>} */
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
        calls.push({ url, init });
        if (url === EU + '/models') return Response.json({ data: models }, { status });
        if (url === EU + '/pricing') return Response.json({ data: prices }, { status: priceStatus });
        if (url !== EU + '/chat/completions') throw new Error('unexpected destination');
        if (chatStatus !== 200) return new Response('unavailable', { status: chatStatus });
        if (!JSON.parse(String(init.body)).stream) return Response.json({ choices: [{ message: { content: 'hello' } }], usage });
        const frames = [
            { choices: [{ delta: { content: 'hello' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
            { choices: [], usage },
        ];
        return new Response(frames.map(f => 'data: ' + JSON.stringify(f) + '\n\n').join('') + 'data: [DONE]\n\n');
    });
    return calls;
}

test('the factory only detects the exact EU host, and it is an external provider', () => {
    assert.equal(getAdapter('greenpt', US), adapter);
    assert.equal(getAdapter(null, EU), adapter);
    for (const url of [US, EU + '/proxy', 'https://api.greenpt.ai.example/v1']) assert.notEqual(getAdapter(null, url), adapter);
    assert.equal(classifyProvider({ providerType: 'greenpt', url: EU }).isExternal, true);
    assert.notEqual(usageLogFields({ ...usage, provider_type: 'greenpt' }, 'openai').provider_type, 'greenpt');
    assert.equal(usageLogFields({ ...usage, provider_type: 'openai' }, 'greenpt').provider_type, 'greenpt');
});

for (const { id, pricing } of offers) {
    test(id + ': EU discovery, chat and final stream usage share the exact EU tariff', async t => {
        const calls = fixture(t);
        const discovered = await adapter.listModels('fixture', US);
        assert.deepEqual(discovered.map(m => m.id), offers.map(m => m.id));
        const selection = 'greenpt/' + id;
        const normal = await adapter.chat('fixture', US, id, []);
        /** @type {Array<{ type: string, data: any }>} */
        const events = [];
        await adapter.stream('fixture', US, selection, [], {}, (/** @type {string} */ type, /** @type {any} */ data) => events.push({ type, data }));
        assert.deepEqual(events.map(e => e.type), ['text', 'done']);
        const done = events[1].data;
        assert.equal(done.stop_reason, 'stop');
        const acc = createUsageAccumulator();
        acc.add(done);
        const rate = (/** @type {unknown} */ u, model = id) => rateUsage({ model, ...usageLogFields(u) });
        const bill = rate(normal.usage);
        for (const row of [bill, rate(done), rate(acc.total(), selection)]) {
            assert.equal(row.provider, 'greenpt');
            assert.equal(row.currency, 'EUR');
            assert.equal(row.price_input, pricing.promptToken);
            assert.equal(row.price_cache_read, pricing.cachedPromptToken);
            assert.equal(row.price_output, pricing.completionToken);
            const expected = (300 * pricing.promptToken + 700 * pricing.cachedPromptToken + 30 * pricing.completionToken) / 1e6;
            assert.ok(Math.abs(row.cost - expected) < 1e-12);
        }
        assert.deepEqual(getModelCost(id, { provider_type: 'openai' }), other);
        assert.equal(getModelCostsForConfig([{ id, providerName: 'GreenPT EU', providerType: 'greenpt' }])[0].input, pricing.promptToken);
        registerLocalModel(id);
        assert.equal(rate(normal.usage).cost, bill.cost);
        assert.equal(rateUsage({ model: id, ...usage }).cost_basis, 'local');
        assert.deepEqual(calls.map(c => c.url), ['/models', '/pricing', '/chat/completions', '/chat/completions'].map(s => EU + s));
        for (const { url, init } of calls) {
            assert.equal(init.redirect, 'error');
            assert.equal(new Headers(init.headers).get('authorization'), url.endsWith('/pricing') ? null : 'Bearer fixture');
            if (init.body) {
                const body = JSON.parse(String(init.body));
                assert.equal(init.method, 'POST');
                assert.equal(body.model, id);
                if (body.stream) assert.equal(body.stream_options.include_usage, true);
            }
        }
    });
}

test('only the authenticated EU catalogue grants availability, and a rejected chat is never retried elsewhere', async t => {
    const calls = fixture(t, { models: [{ id: 'glm-5.4' }], chatStatus: 404 });
    assert.deepEqual(await adapter.listModels('', US), []);
    assert.deepEqual((await adapter.listModels('fixture', US)).map(m => m.id), ['glm-5.4']);
    await assert.rejects(adapter.chat('fixture', US, 'missing', []), /404.*unavailable/);
    assert.deepEqual(calls.map(c => c.url), [EU + '/models', EU + '/pricing', EU + '/chat/completions']);
});

test('a failed EU discovery cannot fall back to pricing or another region', async t => {
    const calls = fixture(t, { status: 401 });
    assert.deepEqual(await adapter.listModels('fixture', US), []);
    assert.deepEqual(calls.map(c => c.url), [EU + '/models']);
});

test('a price feed outage keeps chat available without borrowing the other host’s rates', async t => {
    fixture(t, { priceStatus: 503 });
    const models = await adapter.listModels('fixture', EU);
    assert.equal(models.length, 2);
    assert.equal(rateUsage({ model: models[0].id, provider_type: 'greenpt', ...usage }).cost_basis, 'unknown');
});

test('catalogue limits, cache discounts and stream accounting follow the requested EU model', () => {
    const data = [
        { id: 'plain', type: 'LLM', pricing: { promptToken: 2, completionToken: 3 } },
        { id: 'free-cache', type: 'LLM', maxOutputTokens: 4096, pricing: { promptToken: 2, cachedPromptToken: 0, completionToken: 3 } },
        { id: 'audio', type: 'STT' },
    ];
    const models = priceGreenptModels(data.map(({ id }) => ({ id })), { data });
    assert.deepEqual(models.map(m => m.id), ['plain', 'free-cache']);
    assert.equal(rateUsage({ model: 'greenpt/plain', ...usage }).price_cache_read, 2);
    assert.equal(rateUsage({ model: 'greenpt/free-cache', ...usage }).price_cache_read, 0);
    const extraBody = { model: 'another-model', stream: false, stream_options: { include_usage: false } };
    const request = adapter.buildRequestBody('greenpt/free-cache', [], { stream: true, maxTokens: 8192, extraBody });
    assert.equal(request.model, 'free-cache');
    assert.equal(request.max_tokens, 4096);
    assert.equal(request.stream, true);
    assert.deepEqual(request.stream_options, { include_usage: true });
});

test('a missing or malformed EU tariff never falls through to another host', async t => {
    fixture(t, { prices: [{ ...offers[0], pricing: { ...offers[0].pricing, cachedPromptToken: -1 } }] });
    await adapter.listModels('fixture', EU);
    for (const { id } of offers) {
        assert.equal(getModelPricingDetail(id, 'greenpt'), null);
        assert.equal(getModelCost(id, { provider_type: 'greenpt' }), null);
        assert.equal(rateUsage({ model: 'greenpt/' + id, ...usage }).cost_basis, 'unknown');
    }
});
