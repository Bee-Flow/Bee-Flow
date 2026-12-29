// @typecheck strict
'use strict';

// Real admin routes, provider resolution and usage rows on a disposable DB.
// Only the three fixed GreenPT requests and the FX quote are fixtures.
process.env.NODE_ENV = 'test';
delete process.env.REDIS_URL;
process.env.MASTER_ENCRYPTION_KEY = require('node:crypto').randomBytes(32).toString('hex');
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../../testUtils/routeHarness');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');
const { createPlatformAdminGate } = require('../../auth/requirePlatformAdmin');
const { PLATFORM_ADMIN, ORG_ADMIN, MEMBER } = require('./platformAdmin.testkit');
const gate = createPlatformAdminGate({ isSuperAdmin: req => /** @type {any} */ (req).session?.user?.role === 'admin' });
const pg = ladderPglite();
const { api } = h.routeUnderTest(test, '/ai', () => [require('./config/instanceConfig'), require('./providers')], {
    pg, gates: { hasPlatformAdminAccess: gate.hasPlatformAdminAccess, requirePlatformAdmin: gate.requirePlatformAdmin },
});
const llm = require('../../core/llm/llmClient');
const { rateUsage, resolveBilledModel } = require('../../core/llm/modelCosts');
const { createLogUsage } = require('../../stores/usage/logUsage');
const { logUsage } = createLogUsage({
    rateUsage, resolveBilledModel,
    loadCurrency: () => ({ getUsdToCurrencyRate: async () => 1 }),
    loadPaygDrain: () => { throw new Error('No metered plans in this fixture'); },
});

test('only platform admins manage GreenPT EU and the selected chat stores the EU rates', async t => {
    const key = 'synthetic-eu-credential';
    const body = { greenptApiKey: key };
    const admin = { user: PLATFORM_ADMIN };
    const partner = { ...ORG_ADMIN, organizationId: 'org2' };
    const remove = '/ai/config/key/greenpt_api_key';
    for (const user of [MEMBER, partner]) {
        assert.equal((await api.call('POST', '/ai/config', { user, body })).status, 403);
        assert.equal((await api.call('DELETE', remove, { user })).status, 403);
    }
    const saved = await api.call('POST', '/ai/config', { ...admin, body });
    assert.equal(saved.status, 200, saved.text);
    assert.equal((await api.call('GET', '/ai/config', admin)).body.hasGreenptKey, true);
    assert.equal((await api.call('GET', '/ai/config', { user: partner })).body.hasGreenptKey, undefined);
    const list = await api.call('GET', '/ai/providers', { user: MEMBER });
    assert.ok(!list.text.includes(key));
    assert.deepEqual(list.body.providers, [{ id: 'greenpt-default', type: 'greenpt', name: 'GreenPT EU', model: '' }]);

    const realFetch = globalThis.fetch;
    const id = 'glm-5.4';
    const selection = 'greenpt/' + id;
    t.mock.method(globalThis, 'fetch', async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
        if (url.startsWith('http://127.0.0.1:')) return realFetch(url, init);
        if (url === 'https://api.greenpt.ai/v1/pricing') {
            return Response.json({ data: [{ id, type: 'LLM', pricing: { promptToken: 1.5, cachedPromptToken: 0.3, completionToken: 5 } }] });
        }
        assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + key);
        if (url === 'https://api.greenpt.ai/v1/models') return Response.json({ data: [{ id }] });
        assert.equal(url, 'https://api.greenpt.ai/v1/chat/completions');
        const request = JSON.parse(String(init.body));
        assert.equal(request.model, id);
        const usage = { prompt_tokens: 80, completion_tokens: 6, prompt_tokens_details: { cached_tokens: 30 } };
        if (request.stream) {
            const last = JSON.stringify({ choices: [], usage });
            return new Response(`data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: ${last}\n\ndata: [DONE]\n\n`);
        }
        return Response.json({ choices: [{ message: { content: 'hello' } }], usage });
    });
    const answer = await api.call('GET', '/ai/providers/greenpt-default/models', admin);
    assert.equal(answer.body.models[0].id, selection);
    const result = await llm.chat(selection, [{ role: 'user', content: 'hello' }]);
    await logUsage({ model: selection, ...result.usage });
    /** @type {Record<string, unknown>[]} */
    const finished = [];
    await llm.stream(selection, [{ role: 'user', content: 'hello' }], {}, (/** @type {string} */ event, /** @type {Record<string, unknown>} */ data) => {
        if (event === 'done') finished.push(data);
    });
    assert.equal(finished.length, 1);
    await logUsage({ model: selection, ...finished[0] });
    const { rows } = await pg.query('SELECT price_currency, price_input, price_cache_read, price_output, cached_tokens FROM ai_usage_log');
    const expected = { price_currency: 'EUR', price_input: 1.5, price_cache_read: 0.3, price_output: 5, cached_tokens: 30 };
    assert.deepEqual(rows, [expected, expected]);

    assert.equal((await api.call('DELETE', remove, admin)).status, 200);
    assert.equal((await api.call('GET', '/ai/config', admin)).body.hasGreenptKey, false);
    assert.deepEqual((await api.call('GET', '/ai/providers', admin)).body.providers, []);
    await assert.rejects(llm.chat(selection, []), /unavailable on GreenPT EU/);
});

test('clearing a GreenPT default keeps the Mistral key paired with its own endpoint', async () => {
    const admin = { user: PLATFORM_ADMIN };
    const { getAIConfig } = require('../../core/llm/providerConfig');
    const configStore = require('../../stores/configStore');
    const mistralApiKey = 'synthetic-mistral-credential';
    const body = { greenptApiKey: 'synthetic-eu-credential', mistralApiKey };
    assert.equal((await api.call('POST', '/ai/config', { ...admin, body })).status, 200);
    const before = await configStore.getConfig('ai');
    assert.equal((await api.call('PUT', '/ai/providers/greenpt-default/default', { ...admin, body: {} })).status, 200);
    assert.equal((await getAIConfig()).providerType, 'greenpt');
    for (const change of [{ greenptApiKey: 'replacement-credential' }, { greenptApiKey: null }]) {
        assert.equal((await api.call('POST', '/ai/config', { ...admin, body: change })).status, 200);
        const saved = await configStore.getConfig('ai');
        assert.equal(saved.url, before.url);
        assert.equal(saved.model, before.model);
    }
    const active = await getAIConfig();
    assert.equal(active.providerType, 'mistral');
    assert.equal(active.url, 'https://api.mistral.ai/v1');
    assert.equal(active.apiKey, mistralApiKey);
});
