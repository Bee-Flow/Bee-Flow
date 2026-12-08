// @typecheck strict
/**
 * Agent Search Tools — Self-hosted AI-powered search integration
 *
 * Provides web search with reranking + KB hybrid search via the
 * Agent Search Engine service (Serper.dev + GPU inference).
 * URL is configured globally by admin in Admin → AI Config.
 */

const configStore = require('../stores/configStore');
const log = require('../telemetry/log');
const { READ_URL_TOOLS } = require('./readUrlTools');
const { WEB_SCREENSHOT_TOOLS } = require('./webScreenshotTools');
const { RECENCY_VALUES } = require('./serperSearch');
const { webSearchProviderStatus } = require('./webSearchAvailability');
const { keepServiceImages, serviceMarkdown, servicePicturesLater } = require('./searchServiceAnswer.mts');
const { cardFromService, handCard, withPictures } = require('../core/webSearch/searchCard.mts');

/** @typedef {{ type: string, function: { name: string, description: string, parameters: { type: string, properties: Record<string, object>, required?: string[] } } }} ToolDef */

/**
 * Tool definitions in OpenAI function-calling format.
 * @type {ToolDef[]}
 */
const AGENT_SEARCH_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'agent_search',
            description: `Search the web for current information via Google. Use this for up-to-date facts, news, weather, prices, technical docs, or to verify claims.

WHEN NOT TO USE: if the user already gave you a specific URL, read that page (or PDF) with the read_url tool (use its find parameter for a specific article or paragraph) instead of searching. Use browse_web only for interactive or JS-rendered pages and logins. agent_search is for DISCOVERING pages when you don't have a URL.

MODE SELECTION — pick the right mode for the task:
• "web" (DEFAULT) — reads the top pages and returns the passages that match your query, reranked, ~2-4s. Best answer quality. Use for most queries.
• "web_fast" — snippet-only, ~1s. Use ONLY for trivial one-fact lookups: a single date, price, or yes/no answer.
• "images" — pictures for the query (Google Images), up to 10, each with its title, size and the page it was found on. Use it when the user wants pictures or photos, or when a visual answer needs them (show_ui Image components, a gallery, a product or place shown).
(For questions about the agent's own uploaded documents / knowledge base, use the dedicated knowledge-search tool when available — NOT this web tool.)

DETAIL LEVEL (web & web_fast modes) — controls how much content is returned:
• "basic" — compact 3-5 bullet summary (~300 tokens). Use for simple questions: "what year was X founded", weather, quick facts.
• "detailed" (DEFAULT) — key points + structured sections. Use for most queries: product comparisons, how-to, explanations.
• "highly_detailed" — maximum content preserved (~2000+ tokens). Use for deep research: technical docs, full articles, academic topics.
Note: In web_fast mode, all snippets are synthesized into one AI-written summary at the requested detail level.

QUERY TIPS:
• Write SHORT queries (2-6 words), like you would type into Google
• Good: "weer Amsterdam vandaag", "GPT-5 release date", "React useEffect cleanup"
• Bad: "what is the current weather forecast temperature in Amsterdam Netherlands today March 2026"
• Search in the user's language for local topics (Dutch for Dutch weather, etc.)
• If results are poor, retry with different keywords — don't repeat the same query
• For news, prices, events or anything that changes, set recency ("day", "week", "month" or "year") so old pages are left out

IMAGES:
• "web" results and "images" results can carry pictures as "Image: /api/storage/file/..." lines. These are Bee Flow copies of the pictures, kept for this user: use them exactly as given (in show_ui Image components or as markdown images ![title](address)), never invent, shorten or rewrite them, and never use a picture address from a web page instead.

CITATION RULES:
• ALWAYS cite sources from the search results — NEVER invent URLs
• Use inline citations naturally: "The law takes effect on 1 July ([Rijksoverheid](https://www.rijksoverheid.nl/...))."
• Use the link of the result a fact came from as its citation; mention the date when it matters (results show the publication date where known)
• End with a "**Sources**" section listing all used sources as numbered markdown links, unless you show the results as a card: then the links go in the card and the text needs no Sources section`,
            parameters: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        description: 'Short Google-style search query, 2-6 words. Use the language most likely to yield good results.'
                    },
                    mode: {
                        type: 'string',
                        enum: ['web', 'web_fast', 'images'],
                        description: 'web = full page content (default, best quality), web_fast = snippets only (only for trivial single-fact lookups), images = pictures for the query'
                    },
                    max_results: {
                        type: 'integer',
                        description: 'Number of results to return (1-10). Default 5. Use 3 for quick lookups, 8-10 for thorough research. In "images" mode: the number of pictures (default 10).'
                    },
                    fetch_top_n: {
                        type: 'integer',
                        description: 'Pages to fetch full content for (1-5, default 2). Only used in "web" mode. Higher = richer content, slower response.'
                    },
                    detail_level: {
                        type: 'string',
                        enum: ['basic', 'detailed', 'highly_detailed'],
                        description: 'Content detail level (web & web_fast). "basic": compact 3-5 bullet summary for quick facts. "detailed" (default): key points + sections for standard queries. "highly_detailed": preserves maximum content for deep research, articles, or technical documentation.'
                    },
                    recency: {
                        type: 'string',
                        enum: ['day', 'week', 'month', 'year'],
                        description: 'Optional: only results from the past day, week, month or year. Use it for news, prices, events and other things that change.'
                    }
                },
                required: ['query']
            }
        }
    }
];

// ─── Tool Execution ────────────────────────────────────────────

/**
 * AGENT_SEARCH_TIMEOUT_MS: how long one request to the search service may take.
 * Default 30 s, 0 = no timeout.
 */
function searchTimeoutMs() {
    const raw = process.env.AGENT_SEARCH_TIMEOUT_MS;
    if (raw == null || String(raw).trim() === '') return 30000;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 30000;
}

/**
 * A failed search as the `{ error }` object every tool caller already reads as
 * a failure. A timeout says how long it waited, not the runtime's wording.
 * @param {unknown} err
 * @param {number} timeoutMs
 */
function searchFailure(err, timeoutMs) {
    const e = /** @type {Error} */ (err);
    const timedOut = !!e && (e.name === 'TimeoutError' || e.name === 'AbortError') && timeoutMs > 0;
    const wait = timeoutMs < 1000 ? `${timeoutMs} ms` : `${Math.round(timeoutMs / 1000)} s`;
    const why = timedOut ? `timeout after ${wait}` : (e && e.message) || String(err);
    return { error: `Search failed: ${why}` };
}

/**
 * The agent_search arguments as the model sends them.
 * @typedef {{ query?: string, mode?: string, max_results?: string, fetch_top_n?: string, detail_level?: string, recency?: string }} WebSearchArgs
 */

/**
 * @typedef {import('./searchServiceAnswer.mts').ServiceResponse} ServiceResponse
 * @typedef {import('./searchServiceAnswer.mts').SearchContext} SearchContext
 * @typedef {import('../core/webSearch/webImages.mts').ImageOwner} ImageOwner
 */

/**
 * @param {string} toolName
 * @param {WebSearchArgs} args
 * @param {SearchContext} [ctx]
 */
async function executeAgentSearchTool(toolName, args, ctx = {}) {
    const envUrl = process.env.SEARCH_SERVICE_URL;
    let configUrl = null;
    try {
        configUrl = !envUrl ? await configStore.getConfig('agent_search_url') : null;
    } catch (cfgErr) {
        log.warn(`[AgentSearch] Config lookup failed (agent_search_url), using env only: ${/** @type {Error} */ (cfgErr).message}`);
    }
    const searchUrl = envUrl || configUrl;
    log.info(`[AgentSearch] URL resolved: "${searchUrl}" (source: ${envUrl ? 'env SEARCH_SERVICE_URL' : configUrl ? 'admin config (agent_search_url)' : 'NONE'})`);
    if (!searchUrl) {
        log.error('[AgentSearch] ERROR: No search URL configured — set SEARCH_SERVICE_URL env var or agent_search_url in Admin → AI Config');
        return { error: 'Agent Search URL not configured. Set SEARCH_SERVICE_URL env var or configure it in Admin → AI configuration → Search & retrieval.' };
    }

    if (toolName !== 'agent_search') {
        return { error: `Unknown Agent Search tool: ${toolName}` };
    }

    const { query, mode, max_results, fetch_top_n, detail_level, recency } = args;
    if (!query) return { error: 'query is required' };

    // Load admin-configured defaults (resilient to transient DB failures)
    /** @type {{ mode?: string, web_fast?: Record<string, string>, web?: Record<string, string>, include_citations?: boolean }} */
    let defaults = {};
    try {
        defaults = (await configStore.getConfig('agent_search_defaults')) || {};
    } catch (cfgErr) {
        log.warn(`[AgentSearch] Config lookup failed (agent_search_defaults), using built-in defaults: ${/** @type {Error} */ (cfgErr).message}`);
    }

    // Determine effective mode. WEB-ONLY: this tool has no agent context, so it
    // cannot supply tenant_id/kb_ids — 'kb'/'auto' would 400 at the search
    // service ("kb mode requires tenant_id and kb_ids"). KB retrieval is handled
    // by the dedicated, context-aware KB_SEARCH_TOOLS / performKnowledgeSearch
    // path. Coerce any stale 'kb'/'auto' request (cached tool def, admin default)
    // down to a working web search rather than forwarding a doomed mode.
    const allowedModes = ['web', 'web_fast'];
    const searchMode = allowedModes.includes(/** @type {string} */ (mode)) ? /** @type {string} */ (mode) : (allowedModes.includes(/** @type {string} */ (defaults.mode)) ? /** @type {string} */ (defaults.mode) : 'web');
    const isWebFast = searchMode === 'web_fast';

    // Use per-mode settings from new nested config, with fallbacks for old flat config
    const modeDefaults = isWebFast ? (defaults.web_fast || {}) : (defaults.web || {});
    const maxResults = Math.min(Math.max(parseInt(String(max_results)) || parseInt(/** @type {string} */ (modeDefaults.max_results)) || (isWebFast ? 10 : 5), 1), isWebFast ? 20 : 10);
    const fetchTopN = isWebFast ? 1 : Math.min(Math.max(parseInt(String(fetch_top_n)) || parseInt(/** @type {string} */ (modeDefaults.fetch_top_n)) || 3, 1), 5);
    const maxTokens = parseInt(modeDefaults.max_tokens_markdown) || (isWebFast ? 1500 : 2000);
    const includeCitations = defaults.include_citations !== false;

    // Resolve detail_level (only meaningful for web mode)
    const detailLevel = ['basic', 'detailed', 'highly_detailed'].includes(/** @type {string} */ (detail_level)) ? /** @type {string} */ (detail_level) : (modeDefaults.detail_level || 'detailed');

    log.info(`[AgentSearch] Searching: query ${String(query || '').length} chars (mode=${searchMode}, max=${maxResults}, fetch=${fetchTopN}, detail=${detailLevel})`);
    log.info(`[AgentSearch] Config — includeCitations=${includeCitations}, maxTokens=${maxTokens}`);

    const apiUrl = searchUrl.replace(/\/$/, '');
    // `recency` goes as a header, not in the body: the hosted search service
    // forbids unknown body keys and has no period filter; this server's own
    // search route (routes/search.js) reads the header.
    const payload = {
        query,
        mode: searchMode,
        web: { max_results: maxResults, fetch_top_n: fetchTopN },
        response: { include_citations: includeCitations, max_tokens_markdown: maxTokens, detail_level: detailLevel },
    };

    const timeoutMs = searchTimeoutMs();
    try {
        // Forward Serper API key if configured in admin dashboard (resilient to DB failures)
        let serperKey = null;
        try {
            serperKey = await configStore.getSecret('serper_api_key');
        } catch (cfgErr) {
            log.warn(`[AgentSearch] Secret lookup failed (serper_api_key): ${/** @type {Error} */ (cfgErr).message}`);
        }
        /** @type {Record<string, string>} */
        const headers = { 'Content-Type': 'application/json' };
        if (serperKey) headers['X-Serper-Key'] = serperKey;
        if (recency && RECENCY_VALUES.includes(recency)) headers['X-Search-Recency'] = recency;
        const apiKey = process.env.SERVICES_API_KEY;
        if (apiKey) headers['X-API-Key'] = apiKey;

        const fetchUrl = `${apiUrl}/tools/search`;
        log.info(`[AgentSearch] POST ${fetchUrl}`);

        const startTime = Date.now();
        // nosemgrep: semgrep.beeflow-bare-fetch -- the instance's own search sidecar (SEARCH_SERVICE_URL or the platform admin's agent_search_url), an internal host safeFetch would refuse; the query, not the target, comes from the model
        const response = await fetch(fetchUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
        });

        log.info(`[AgentSearch] Response: status=${response.status} (${Date.now() - startTime}ms)`);

        if (!response.ok) {
            const text = await response.text();
            log.error(`[AgentSearch] ERROR: HTTP ${response.status} from ${fetchUrl}`);
            log.error(`[AgentSearch] Response body: ${text.length} chars`);
            throw new Error(`Agent Search API error (${response.status}): ${text}`);
        }

        const data = /** @type {ServiceResponse} */ (await response.json());
        const results = Array.isArray(data.results) ? data.results : [];

        log.info(`[AgentSearch] Found ${results.length} results (mode=${data.mode_used})`);

        // Empty-results path: don't return a "successful" markdown wrapper
        // with 0 results — the model reads that as "search worked, nothing
        // exists" and writes a polished apology to the user. Surface it as a
        // recoverable error instead so the model retries with different
        // keywords or surfaces the failure honestly.
        if (results.length === 0) {
            const responseShapeKeys = Object.keys(data || {}).join(',');
            log.warn(`[AgentSearch] Empty results for a query of ${String(query).length} chars (mode=${searchMode}). Upstream response keys: [${responseShapeKeys}]. Possible causes: search service returned no hits, Serper quota exhausted, or response shape mismatch.`);
            return {
                error: `Search returned 0 results for "${query}".`,
                noResults: true,
                hint: 'The web search service is reachable but produced no hits; this is usually transient (rate limit, upstream service issue, or overly narrow query). Try: (1) a shorter or differently-worded query, (2) searching in English instead of the user\'s language, or (3) reporting that current news could not be retrieved if multiple retries fail. Do NOT fabricate sources or article content.',
                results_count: 0,
                query,
                mode_used: data.mode_used || searchMode,
            };
        }

        const images = searchMode === 'web' ? await keepServiceImages(results, data, ctx) : new Map();
        const modeUsed = data.mode_used || searchMode;
        const markdown = serviceMarkdown({ query: String(query), modeUsed, results, maxTokens, data, images });
        if (ctx.onResults) {
            const card = cardFromService({ query: String(query), modeUsed, results, data, images });
            // The hits still without a picture: their page's own, after the text and for the card only.
            const later = searchMode === 'web' ? servicePicturesLater(results, images, ctx) : null;
            handCard(ctx.onResults, card, later ? later.then((kept) => {
                const updated = withPictures(card, kept);
                return updated === card ? null : updated;
            }) : null);
        }
        return markdown;

    } catch (err) {
        log.error(`[AgentSearch] ERROR: ${/** @type {Error} */ (err).message}`);
        log.error(`[AgentSearch] Stack:`, /** @type {Error} */ (err).stack);
        return searchFailure(err, timeoutMs);
    }
}

/** @param {string} toolName */
function isAgentSearchTool(toolName) {
    return toolName === 'agent_search';
}

/**
 * Provider-aware web-search execution: the one entry for "run a web search the
 * way the admin configured it" (core/toolDispatcher, the egress probe and
 * server-side callers), so nobody hardwires the search-service path.
 *
 * In this process (integrations/nodeSearchTools.js) when the provider is
 * node-search, when agent-search has no service URL but a Serper key, and when
 * the service URL is this server's own search route with a Serper key (the
 * self-host default): the full pipeline (pages read, passages, Google's answer
 * box, recency) instead of a round trip to itself. Otherwise the search service.
 * Mode "images" runs in this process on any provider (integrations/imageSearch.mts):
 * the search service has no image mode.
 *
 * `ctx.imageOwner` is the member the pictures of the results are kept for
 * (core/webSearch/webImages.mts); without one, or incognito, no pictures.
 * `ctx.onResults` gets the web results card of each search that found
 * something (core/webSearch/searchCard.mts), on every route.
 * @param {string} toolName
 * @param {WebSearchArgs} args
 * @param {SearchContext} [ctx]
 * @param {{ status?: typeof webSearchProviderStatus, inProcessSearch?: (toolName: string, args: WebSearchArgs, deps: { imageOwner?: ImageOwner | null, onResults?: SearchContext['onResults'] }) => Promise<unknown>,
 *   serviceSearch?: typeof executeAgentSearchTool, imageSearch?: (args: WebSearchArgs, ctx: SearchContext) => Promise<unknown> }} [deps]  test seams
 */
async function executeWebSearch(toolName, args, ctx = {}, deps = {}) {
    if (toolName === 'agent_search' && args?.mode === 'images') {
        return await (deps.imageSearch || require('./imageSearch.mts').executeImageSearch)(args, ctx);
    }
    let inProcess = false;
    try {
        inProcess = (await (deps.status || webSearchProviderStatus)()).inProcess;
    } catch (cfgErr) {
        log.warn(`[AgentSearch] provider routing failed, using service path: ${/** @type {Error} */ (cfgErr).message}`);
    }
    if (inProcess) return await (deps.inProcessSearch || require('./nodeSearchTools').executeNodeSearchTool)(toolName, args, { imageOwner: ctx.imageOwner || null, onResults: ctx.onResults || null });
    return await (deps.serviceSearch || executeAgentSearchTool)(toolName, args, ctx);
}

/** Is a web search set up on this installation? (webSearchAvailability.js, for callers outside integrations/) */
async function webSearchAvailable() {
    return (await webSearchProviderStatus()).available;
}

// read_url rides on the web-search app: same gate (provider configured, app on),
// same registry attribution (curated-agent grants, automation palette), so it
// can never be reachable where web search is not.
AGENT_SEARCH_TOOLS.push(...READ_URL_TOOLS);

/**
 * Every tool of the Web Search app: the text tools above plus web_screenshot.
 * The app registry (automation/toolRegistry.js) reads THIS list, so an agent's
 * grant on Web Search covers the screenshot and an agent without that grant
 * never gets it. The chats that offer only the text tools (notebook, webpage
 * builder, App Studio, the automation builder) keep AGENT_SEARCH_TOOLS; the
 * screenshot is offered where a browser backend exists
 * (core/integrations/integrationToolGroups.js addWebSearchTools).
 */
const AGENT_SEARCH_APP_TOOLS = [...AGENT_SEARCH_TOOLS, ...WEB_SCREENSHOT_TOOLS];

module.exports = {
    AGENT_SEARCH_TOOLS,
    AGENT_SEARCH_APP_TOOLS,
    WEB_SCREENSHOT_TOOLS,
    executeAgentSearchTool,
    executeWebSearch,
    webSearchAvailable,
    isAgentSearchTool,
    searchTimeoutMs,
};
