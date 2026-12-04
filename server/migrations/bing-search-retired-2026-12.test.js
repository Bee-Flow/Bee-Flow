'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { up } = require('./bing-search-retired-2026-12');

/** An in-memory config: plain values and secrets in one table, as in the store. */
function fakeConfig(rows) {
    const table = new Map(Object.entries(rows));
    return {
        table,
        configStore: {
            getConfig: async (k) => table.get(k) ?? null,
            getSecret: async (k) => table.get(k) ?? null,
            setConfig: async (k, v) => { table.set(k, v); return true; },
            deleteConfig: async (k) => table.delete(k),
        },
    };
}

test('bing with a Serper key moves to node-search, and the Bing key and market go', async () => {
    const { table, configStore } = fakeConfig({ search_provider: 'bing', bing_search_key: 'k', bing_search_market: 'nl-NL', serper_api_key: 's' });
    const out = await up({ configStore, env: {} });
    assert.deepEqual(out, { provider: 'node-search', deleted: ['bing_search_key', 'bing_search_market'] });
    assert.equal(table.get('search_provider'), 'node-search');
    assert.equal(table.has('bing_search_key'), false);
    assert.equal(table.get('serper_api_key'), 's', 'the Serper key stays');
});

test('a Serper key from the environment counts too', async () => {
    const { table, configStore } = fakeConfig({ search_provider: 'bing' });
    await up({ configStore, env: { SERPER_API_KEY: 's' } });
    assert.equal(table.get('search_provider'), 'node-search');
});

test('bing without a Serper key falls back to the default provider', async () => {
    const { table, configStore } = fakeConfig({ search_provider: 'bing', bing_search_key: 'k' });
    const out = await up({ configStore, env: {} });
    assert.equal(out.provider, 'default');
    assert.equal(table.has('search_provider'), false);
});

test('another provider is left alone; a stray Bing key is still removed; a rerun changes nothing', async () => {
    const { table, configStore } = fakeConfig({ search_provider: 'disabled', bing_search_key: 'k' });
    assert.deepEqual(await up({ configStore, env: {} }), { provider: null, deleted: ['bing_search_key'] });
    assert.equal(table.get('search_provider'), 'disabled');
    assert.deepEqual(await up({ configStore, env: {} }), { provider: null, deleted: [] });
});
