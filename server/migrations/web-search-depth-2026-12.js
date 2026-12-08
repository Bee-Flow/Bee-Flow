#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: the stored web search defaults get the depth of this version (2026-12).
 *
 * Until now `agent_search_defaults` was a suggestion: every search call chose its own mode, result count and page
 * count, and the stored values applied only when a call named none. From this version the stored values ARE the
 * depth of every search (integrations/nodeSearchFormat.mts). A row saved under the old meaning would silently
 * become a policy nobody chose: a stored quick mode would switch page reading off for the whole installation.
 *
 * So, once per installation:
 *   - mode `web_fast` becomes `web` (an administrator who wants snippets only chooses the quick mode again);
 *   - the `web` values are raised to this version's defaults (results, pages read, characters per page; the
 *     WEB_SEARCH_DEFAULT_* settings), never lowered, and a `basic` detail level becomes `detailed`;
 *   - an old flat row (values at the top level) is written in the per-mode shape;
 *   - the quick mode's own values are kept as they are.
 * An installation without a stored row needs nothing: the defaults apply.
 *
 * The marker `web_search_depth_migrated` makes it run once: a later choice of the administrator is never touched
 * again, whatever reruns the ladder. Auto-runs from server boot. Manual usage:
 *   node server/migrations/web-search-depth-2026-12.js
 */

const DEFAULTS_KEY = 'agent_search_defaults';
const MARKER_KEY = 'web_search_depth_migrated';

/**
 * @typedef {{ getConfig: (key: string) => Promise<unknown>, setConfig: (key: string, value: unknown) => Promise<unknown> }} ConfigPort
 * @typedef {{ results: number, pages: number, pageChars: number }} Depth
 */

/** @param {unknown} v */
const int = (v) => Number.parseInt(String(v ?? ''), 10) || 0;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The row as this version stores it. @param {Record<string, unknown>} stored @param {Depth} depth
 */
function deepened(stored, depth) {
    const web = isObject(stored.web) ? stored.web : stored;
    const detail = typeof web.detail_level === 'string' && web.detail_level !== 'basic' ? web.detail_level : 'detailed';
    return {
        mode: stored.mode === 'web_fast' || typeof stored.mode !== 'string' ? 'web' : stored.mode,
        include_citations: stored.include_citations !== false,
        web: {
            max_results: Math.min(Math.max(int(web.max_results), depth.results), 10),
            fetch_top_n: Math.min(Math.max(int(web.fetch_top_n), depth.pages), 5),
            max_tokens_markdown: Math.min(Math.max(int(web.max_tokens_markdown), depth.pageChars), 5000),
            detail_level: detail,
        },
        web_fast: isObject(stored.web_fast) ? stored.web_fast : { max_results: 10, max_tokens_markdown: 1500, detail_level: 'detailed' },
    };
}

/**
 * @param {{ configStore?: ConfigPort, depth?: Depth }} [deps]
 * @returns {Promise<{ changed: boolean, already: boolean }>}
 */
async function up({ configStore = require('../stores/configStore'), depth = require('../core/webSearch/searchCall.mts').storableDepth() } = {}) {
    if (await configStore.getConfig(MARKER_KEY)) return { changed: false, already: true };
    const stored = await configStore.getConfig(DEFAULTS_KEY);
    let changed = false;
    if (isObject(stored)) {
        const next = deepened(stored, depth);
        changed = JSON.stringify(next) !== JSON.stringify(stored);
        if (changed) await configStore.setConfig(DEFAULTS_KEY, next);
    }
    await configStore.setConfig(MARKER_KEY, true);
    return { changed, already: false };
}

module.exports = { up, DEFAULTS_KEY, MARKER_KEY };

if (require.main === module) {
    up().then((out) => {
        console.log('[web-search-depth-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
