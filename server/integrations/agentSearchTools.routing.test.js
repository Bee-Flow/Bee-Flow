// @typecheck
/**
 * executeWebSearch: where a web search runs. The self-host default points
 * SEARCH_SERVICE_URL at this server's own /api/search; with a Serper key that
 * search runs in this process (node-search, the full pipeline) instead of a
 * round trip to itself. Another search service, or no key, keeps the HTTP path.
 * The real routing decision (webSearchProviderStatus) over an in-memory config,
 * the two searches recorded through executeWebSearch's seams.
 *
 * Run: cd server && node --test integrations/agentSearchTools.routing.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { executeWebSearch } = require('./agentSearchTools');
const { webSearchProviderStatus } = require('./webSearchAvailability');

/**
 * Run one search under this config and environment; which path ran.
 * @param {{ config?: Record<string, string>, secrets?: Record<string, string>, env?: Record<string, string> }} setup
 */
async function routeOf({ config = {}, secrets = {}, env = {} }) {
    /** @type {string[]} */
    const ran = [];
    const configStore = /** @type {any} */ ({
        getConfig: async (/** @type {string} */ key) => config[key] ?? null,
        getSecret: async (/** @type {string} */ key) => secrets[key] ?? null,
    });
    const answer = await executeWebSearch('agent_search', { query: 'q' }, {}, {
        status: () => webSearchProviderStatus({ configStore, env }),
        inProcessSearch: async () => { ran.push('in-process'); return 'node answer'; },
        serviceSearch: async () => { ran.push('service'); return 'service answer'; },
    });
    return { ran, answer };
}

const OWN_ROUTE = 'http://localhost:3001/api/search';

test('the own search route with a Serper key runs in this process', async () => {
    const out = await routeOf({ env: { SEARCH_SERVICE_URL: OWN_ROUTE }, secrets: { serper_api_key: 'k' } });
    assert.deepStrictEqual(out, { ran: ['in-process'], answer: 'node answer' });
});

test('a separate search service keeps the HTTP path, key or not', async () => {
    assert.deepStrictEqual((await routeOf({ env: { SEARCH_SERVICE_URL: 'https://search.example.test' }, secrets: { serper_api_key: 'k' } })).ran, ['service']);
    assert.deepStrictEqual((await routeOf({ env: { SEARCH_SERVICE_URL: 'https://search.example.test' } })).ran, ['service']);
});

test('node-search runs in this process; a stored bing reads as the default', async () => {
    assert.deepStrictEqual((await routeOf({ config: { search_provider: 'node-search' } })).ran, ['in-process']);
    const bing = await routeOf({ config: { search_provider: 'bing' }, env: { SEARCH_SERVICE_URL: OWN_ROUTE, SERPER_API_KEY: 'k' } });
    assert.deepStrictEqual(bing.ran, ['in-process']);
});

test('a routing failure falls back to the service path', async () => {
    const ran = /** @type {string[]} */ ([]);
    await executeWebSearch('agent_search', { query: 'q' }, {}, {
        status: async () => { throw new Error('config store down'); },
        inProcessSearch: async () => { ran.push('in-process'); return ''; },
        serviceSearch: async () => { ran.push('service'); return ''; },
    });
    assert.deepStrictEqual(ran, ['service']);
});

test('mode images runs the image search on any provider, with the member it keeps pictures for', async () => {
    /** @type {unknown[]} */
    const seen = [];
    const owner = { userId: 'u1', incognito: false };
    const out = await executeWebSearch('agent_search', { query: 'q', mode: 'images' }, { imageOwner: owner }, {
        status: async () => { throw new Error('not consulted'); },
        imageSearch: async (args, ctx) => { seen.push(args.mode, ctx.imageOwner); return 'images answer'; },
        serviceSearch: async () => 'service answer',
    });
    assert.equal(out, 'images answer');
    assert.deepStrictEqual(seen, ['images', owner]);
});

test('mode images: every query of the call gets its own pictures, in one answer; all failing gives the first failure', async () => {
    /** @type {unknown[]} */
    const asked = [];
    const deps = {
        status: async () => { throw new Error('not consulted'); },
        imageSearch: async (/** @type {any} */ args) => {
            asked.push(args);
            return args.query === 'kapot' ? { error: 'Search failed: down' } : `pictures of ${args.query}`;
        },
    };
    const out = await executeWebSearch('agent_search', { query: 'tulpen', queries: ['kapot', 'rozen'], mode: 'images', max_results: 3 }, {}, deps);
    assert.equal(out, 'pictures of tulpen\n\npictures of rozen');
    assert.deepStrictEqual(asked, [
        { query: 'tulpen', mode: 'images', max_results: 3 }, { query: 'kapot', mode: 'images', max_results: 3 },
        { query: 'rozen', mode: 'images', max_results: 3 },
    ], 'each query on its own, with the number of pictures the call asked for');
    asked.length = 0;
    await executeWebSearch('agent_search', { query: 'tulpen', mode: 'images' }, {}, deps);
    assert.deepStrictEqual(asked, [{ query: 'tulpen', mode: 'images' }], 'no number asked: none passed on');

    assert.deepStrictEqual(await executeWebSearch('agent_search', { queries: ['kapot'], mode: 'images' }, {}, deps), { error: 'Search failed: down' });
});

test('the member reaches the in-process search and the service path', async () => {
    const owner = { userId: 'u2' };
    /** @type {unknown[]} */
    const seen = [];
    await executeWebSearch('agent_search', { query: 'q' }, { imageOwner: owner }, {
        status: async () => ({ inProcess: true, available: true, provider: 'node-search', fallbackToNode: false }),
        inProcessSearch: async (_n, _a, deps) => { seen.push(deps.imageOwner); return ''; },
    });
    await executeWebSearch('agent_search', { query: 'q' }, { imageOwner: owner }, {
        status: async () => ({ inProcess: false, available: true, provider: 'agent-search', fallbackToNode: false }),
        serviceSearch: async (_n, _a, ctx) => { seen.push(ctx?.imageOwner); return ''; },
    });
    assert.deepStrictEqual(seen, [owner, owner]);
});

test('onResults reaches the in-process search, the service search and the image search', async () => {
    const onResults = () => {};
    /** @type {unknown[]} */
    const seen = [];
    const deps = {
        inProcessSearch: async (/** @type {string} */ _n, /** @type {unknown} */ _a, /** @type {any} */ d) => { seen.push(['in-process', d.onResults]); return ''; },
        serviceSearch: async (/** @type {string} */ _n, /** @type {unknown} */ _a, /** @type {any} */ c) => { seen.push(['service', c.onResults]); return ''; },
        imageSearch: async (/** @type {unknown} */ _a, /** @type {any} */ c) => { seen.push(['images', c.onResults]); return ''; },
    };
    await executeWebSearch('agent_search', { query: 'q' }, { onResults }, { ...deps, status: async () => /** @type {any} */ ({ inProcess: true }) });
    await executeWebSearch('agent_search', { query: 'q' }, { onResults }, { ...deps, status: async () => /** @type {any} */ ({ inProcess: false }) });
    await executeWebSearch('agent_search', { query: 'q', mode: 'images' }, { onResults }, deps);
    assert.deepStrictEqual(seen, [['in-process', onResults], ['service', onResults], ['images', onResults]]);
});
