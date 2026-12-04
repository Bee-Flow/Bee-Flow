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
 * count as a provider.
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
 * What the installation has set up for search.
 * @param {ReturnType<typeof defaultDeps>} deps
 */
async function settingsOf({ configStore, env }) {
    return {
        agentSearchUrl: String(env.SEARCH_SERVICE_URL || (await configStore.getConfig('agent_search_url')) || ''),
        provider: await configStore.getConfig('search_provider') || 'agent-search',
        hasBingSearchKey: !!(await configStore.getSecret('bing_search_key')),
        hasSerperKey: !!(await configStore.getSecret('serper_api_key')) || !!env.SERPER_API_KEY,
    };
}

/**
 * @returns {Promise<{ available: boolean, provider: string, fallbackToNode: boolean }>}
 */
async function webSearchProviderStatus(deps = defaultDeps()) {
    const { agentSearchUrl, provider, hasBingSearchKey, hasSerperKey } = await settingsOf(deps);
    const hasAgentSearchUrl = !!agentSearchUrl && (hasSerperKey || !isOwnSearchRoute(agentSearchUrl));
    const fallbackToNode = provider === 'agent-search' && !hasAgentSearchUrl && hasSerperKey;
    const available = provider !== 'disabled' && (
        (provider === 'bing' && hasBingSearchKey)
        || (provider === 'node-search' && hasSerperKey)
        || (provider === 'agent-search' && hasAgentSearchUrl)
        || fallbackToNode
    );
    return { available, provider, fallbackToNode };
}

module.exports = { webSearchProviderStatus, isOwnSearchRoute };
