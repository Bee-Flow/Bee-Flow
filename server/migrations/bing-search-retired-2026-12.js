#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: Bing as the web search provider is gone (2026-12).
 *
 * Microsoft retired the Bing Search APIs (v7, Custom Search) on 11 August
 * 2025; every call answers an error since. An installation that still has
 * `search_provider = 'bing'` has had no web search since then. This moves it
 * to a provider that works:
 *
 *   - with a Serper key (stored, or SERPER_API_KEY): `node-search`, the web
 *     search in this process (integrations/nodeSearchTools.js);
 *   - without one: the setting is removed, so the default (`agent-search`,
 *     the search service or this server's own search route) applies and the
 *     admin screen asks for a key like on a new installation.
 *
 * The Bing key and market are deleted as well: a credential for a service that
 * no longer exists is only something to leak. Through configStore (which
 * audits the deletion of the key). Idempotent: a second run finds nothing to
 * change. Auto-runs from server boot. Manual usage:
 *   node server/migrations/bing-search-retired-2026-12.js
 */

const RETIRED_KEYS = ['bing_search_key', 'bing_search_market'];

/**
 * @typedef {{
 *   getConfig: (key: string) => Promise<unknown>,
 *   getSecret: (key: string) => Promise<unknown>,
 *   setConfig: (key: string, value: unknown) => Promise<unknown>,
 *   deleteConfig: (key: string) => Promise<boolean>,
 * }} ConfigPort
 */

/**
 * @param {{ configStore?: ConfigPort, env?: Record<string, string | undefined> }} [deps]
 * @returns {Promise<{ provider: 'node-search' | 'default' | null, deleted: string[] }>}
 */
async function up({ configStore = require('../stores/configStore'), env = process.env } = {}) {
    /** @type {'node-search' | 'default' | null} */
    let provider = null;
    if ((await configStore.getConfig('search_provider')) === 'bing') {
        const hasSerperKey = !!(await configStore.getSecret('serper_api_key')) || !!env.SERPER_API_KEY;
        if (hasSerperKey) {
            await configStore.setConfig('search_provider', 'node-search');
            provider = 'node-search';
        } else {
            await configStore.deleteConfig('search_provider');
            provider = 'default';
        }
    }
    /** @type {string[]} */
    const deleted = [];
    for (const key of RETIRED_KEYS) {
        if (await configStore.deleteConfig(key)) deleted.push(key);
    }
    return { provider, deleted };
}

module.exports = { up, RETIRED_KEYS };

if (require.main === module) {
    up().then((out) => {
        console.log('[bing-search-retired-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
