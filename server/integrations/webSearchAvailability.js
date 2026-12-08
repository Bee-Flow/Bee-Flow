// @typecheck strict
'use strict';
/**
 * Is a web search provider set up on this installation?
 *
 * The one answer getIntegrationTools (direct chat, agents) and the Automation
 * Builder's own chat both read, so a surface can never offer agent_search where
 * the main chat would not, or the other way round. It answers only the
 * installation question; whether THIS user may use the web-search app is the
 * entitlement gate (isAppOn / isIntegrationPermittedForUser) on top of it.
 *
 * When the provider is agent-search but the GPU service URL is gone (a typical
 * CPU-only deploy), a Serper key still gives a working search through
 * node-search; executeWebSearch takes that same fallback at run time.
 *
 * The self-host default points the service URL at this server's own search
 * route (`/api/search`, routes/search.js), which answers web searches with
 * Serper only: without a Serper key that URL searches nothing, so it does not
 * count as a provider. With a key, that search runs in this process
 * (`inProcess`): the same pipeline as node-search, without an HTTP round trip
 * to itself and without the key that route needs (SEARCH_API_KEY).
 *
 * `bing` (stored before Microsoft retired the Bing Search APIs on 2025-08-11;
 * migrations/bing-search-retired-2026-12.js rewrites it) reads as the default.
 */

/**
 * Whether a search service URL is this server's own search route.
 * @param {string} url
 */
function isOwnSearchRoute(url) {
    let path = '';
    try { path = new URL(url).pathname; } catch { return false; }
    while (path.endsWith('/')) path = path.slice(0, -1);
    return path.endsWith('/api/search');
}

function defaultDeps() {
    return { configStore: require('../stores/configStore'), env: process.env };
}

/**
 * The stored provider, with the retired `bing` read as the default.
 * @param {unknown} stored
 */
function providerOf(stored) {
    return typeof stored === 'string' && stored && stored !== 'bing' ? stored : 'agent-search';
}

/**
 * What the installation has set up for search.
 * @param {ReturnType<typeof defaultDeps>} deps
 */
async function settingsOf({ configStore, env }) {
    return {
        agentSearchUrl: String(env.SEARCH_SERVICE_URL || (await configStore.getConfig('agent_search_url')) || ''),
        provider: providerOf(await configStore.getConfig('search_provider')),
        hasSerperKey: !!(await configStore.getSecret('serper_api_key')) || !!env.SERPER_API_KEY,
    };
}

/**
 * `fallbackToNode`: agent-search without any service URL, served by node-search.
 * `inProcess`: the search runs in this process (node-search, that fallback, or
 * the own search route with a Serper key); otherwise it goes to the service URL.
 * @returns {Promise<{ available: boolean, provider: string, fallbackToNode: boolean, inProcess: boolean }>}
 */
async function webSearchProviderStatus(deps = defaultDeps()) {
    const { agentSearchUrl, provider, hasSerperKey } = await settingsOf(deps);
    const own = !!agentSearchUrl && isOwnSearchRoute(agentSearchUrl);
    const hasAgentSearchUrl = !!agentSearchUrl && (hasSerperKey || !own);
    const agentSearch = provider === 'agent-search';
    const fallbackToNode = agentSearch && !hasAgentSearchUrl && hasSerperKey;
    const available = provider === 'node-search' ? hasSerperKey : agentSearch && (hasAgentSearchUrl || fallbackToNode);
    const inProcess = provider === 'node-search' || (agentSearch && hasSerperKey && (!agentSearchUrl || own));
    return { available, provider, fallbackToNode, inProcess };
}

module.exports = { webSearchProviderStatus, isOwnSearchRoute, providerOf };
