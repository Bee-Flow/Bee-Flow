'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { webSearchProviderStatus } = require('./webSearchAvailability');

function deps({ config = {}, secrets = {}, env = {} } = {}) {
    return {
        env,
        configStore: {
            getConfig: async (k) => config[k] ?? null,
            getSecret: async (k) => secrets[k] ?? null,
        },
    };
}

test('agent-search (the default) needs the service URL, from env or admin config', async () => {
    assert.equal((await webSearchProviderStatus(deps())).available, false);
    assert.equal((await webSearchProviderStatus(deps({ env: { SEARCH_SERVICE_URL: 'http://s' } }))).available, true);
    assert.equal((await webSearchProviderStatus(deps({ config: { agent_search_url: 'http://s' } }))).available, true);
});

test('agent-search without its URL falls back to node-search when a Serper key exists', async () => {
    const s = await webSearchProviderStatus(deps({ secrets: { serper_api_key: 'k' } }));
    assert.deepEqual(s, { available: true, provider: 'agent-search', fallbackToNode: true, inProcess: true });
});

test('node-search needs its key; disabled is never available', async () => {
    assert.equal((await webSearchProviderStatus(deps({ config: { search_provider: 'node-search' }, secrets: { serper_api_key: 'k' } }))).available, true);
    assert.equal((await webSearchProviderStatus(deps({ config: { search_provider: 'disabled', agent_search_url: 'http://s' }, secrets: { serper_api_key: 'k' } }))).available, false);
});

test('the server\'s own search route (the self-host default) answers web searches only with a Serper key', async () => {
    const own = { SEARCH_SERVICE_URL: 'http://localhost:3001/api/search' };
    assert.equal((await webSearchProviderStatus(deps({ env: own }))).available, false, 'nothing to search the web with');
    assert.equal((await webSearchProviderStatus(deps({ env: own, secrets: { serper_api_key: 'k' } }))).available, true);
    assert.equal((await webSearchProviderStatus(deps({ env: { ...own, SERPER_API_KEY: 'k' } }))).available, true, 'the key from the environment counts too');
    assert.equal((await webSearchProviderStatus(deps({ config: { agent_search_url: 'https://bee.example/api/search/' } }))).available, false);
    assert.equal((await webSearchProviderStatus(deps({ env: { SEARCH_SERVICE_URL: 'https://search.example' } }))).available, true, 'a search service of its own');
});

test('the retired bing provider reads as the default (agent-search)', async () => {
    const s = await webSearchProviderStatus(deps({ config: { search_provider: 'bing' }, secrets: { bing_search_key: 'k', serper_api_key: 's' } }));
    assert.equal(s.provider, 'agent-search');
    assert.equal(s.available, true, 'through the Serper key');
    assert.equal((await webSearchProviderStatus(deps({ config: { search_provider: 'bing' }, secrets: { bing_search_key: 'k' } }))).available, false, 'a Bing key alone searches nothing');
});

test('the own search route with a Serper key runs in this process; another service does not', async () => {
    const own = { SEARCH_SERVICE_URL: 'http://localhost:3001/api/search' };
    assert.equal((await webSearchProviderStatus(deps({ env: own, secrets: { serper_api_key: 'k' } }))).inProcess, true);
    assert.equal((await webSearchProviderStatus(deps({ env: own }))).inProcess, false, 'no key: nothing to run');
    assert.equal((await webSearchProviderStatus(deps({ env: { SEARCH_SERVICE_URL: 'https://search.example' }, secrets: { serper_api_key: 'k' } }))).inProcess, false);
    assert.equal((await webSearchProviderStatus(deps({ config: { search_provider: 'node-search' } }))).inProcess, true, 'node-search answers its own missing key');
});
