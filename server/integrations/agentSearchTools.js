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
const { keepServiceImages, serviceMarkdownOf, servicePicturesLater } = require('./searchServiceAnswer.mts');
const { searchQueries, queryRule, defaultResults, defaultPages, defaultPageChars } = require('../core/webSearch/searchCall.mts');
const { cardFromService, handCard } = require('../core/webSearch/searchCard.mts');
const { cardIconsLater, cardLater } = require('../core/webSearch/cardLater.mts');

/** @typedef {{ type: string, function: { name: string, description: string, parameters: { type: string, properties: Record<string, object>, required?: string[] } } }} ToolDef */

/** The tool's words about several queries in one call; with one query per call it has no `queries` at all. */
const { single: ONE_QUERY_ONLY, more: MORE_QUERIES, rule: ONE_CALL_RULE } = queryRule();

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

${ONE_CALL_RULE}

MODE:
• "web" (DEFAULT) — the results with the matching passages of the best pages.
• "images" — pictures for the query (Google Images), up to 10, each with its title, size and the page it was found on. Use it when the user wants pictures or photos, or when a visual answer needs them (show_ui Image components, a gallery, a product or place shown).
(For questions about the agent's own uploaded documents / knowledge base, use the dedicated knowledge-search tool when available — NOT this web tool.)

QUERY TIPS:
• Write SHORT queries (2-6 words), like you would type into Google
• Good: "weer Amsterdam vandaag", "GPT-5 release date", "React useEffect cleanup"
• Bad: "what is the current weather forecast temperature in Amsterdam Netherlands today March 2026"
• Search in the user's language for local topics (Dutch for Dutch weather, etc.)
• If the results miss the point, search once more with different keywords; never repeat the same query
• For news, prices, events or anything that changes, set recency ("day", "week", "month" or "year") so old pages are left out

IMAGES:
• "web" results and "images" results can carry pictures as "Image: /api/storage/file/..." lines. These are Bee Flow copies of the pictures, kept for this user: use them exactly as given (in show_ui Image components or as markdown images ![title](address)), never invent, shorten or rewrite them, and never use a picture address from a web page instead.

CITATION RULES:
• Only cite sources from the search results — NEVER invent URLs
• Put the link of the source directly after the claim it supports, as a markdown link whose text is the site name: "The law takes effect on 1 July ([Rijksoverheid](https://www.rijksoverheid.nl/...))."
• Mention the date when it matters (results show the publication date where known)
• Do not end the answer with a list of sources: the sources are shown under the answer. When you show the results as a card, the links go in the card`,
            parameters: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        description: 'Short Google-style search query, 2-6 words. Use the language most likely to yield good results.'
                    },
                    ...(ONE_QUERY_ONLY ? {} : {
                        queries: {
                            type: 'array',
                            items: { type: 'string' },
                            description: `The further searches of the same question, ${MORE_QUERIES}: short Google-style queries like "query". They run at the same time as "query" and come back in the same result. Use this instead of calling the tool again.`
                        },
                    }),
                    mode: {
                        type: 'string',
                        enum: ['web', 'images'],
                        description: 'web = results with the matching passages of the best pages (default), images = pictures for the query'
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
 * The agent_search arguments as the model sends them. Only the queries, the mode (web or images) and the period
 * are read; what an older tool definition still passes about the depth of a search is ignored.
 * @typedef {{ query?: string, queries?: string[], mode?: string, recency?: string, [older: string]: unknown }} WebSearchArgs
 */

/**
 * @typedef {import('./searchServiceAnswer.mts').ServiceResponse} ServiceResponse
 * @typedef {import('./searchServiceAnswer.mts').SearchContext} SearchContext
 * @typedef {import('../core/webSearch/webImages.mts').ImageOwner} ImageOwner
 */

/** Where the search service is: SEARCH_SERVICE_URL, else the administrator's agent_search_url. */
async function serviceUrl() {
    const envUrl = process.env.SEARCH_SERVICE_URL;
    let configUrl = null;
    try {
        configUrl = !envUrl ? await configStore.getConfig('agent_search_url') : null;
    } catch (cfgErr) {
        log.warn(`[AgentSearch] Config lookup failed (agent_search_url), using env only: ${/** @type {Error} */ (cfgErr).message}`);
    }
    const searchUrl = envUrl || configUrl;
    log.info(`[AgentSearch] URL resolved: "${searchUrl}" (source: ${envUrl ? 'env SEARCH_SERVICE_URL' : configUrl ? 'admin config (agent_search_url)' : 'NONE'})`);
    return searchUrl ? String(searchUrl).replace(/\/$/, '') : null;
}

/** @param {number} n @param {number} min @param {number} max */
const clamp = (n, min, max) => Math.min(Math.max(n, min), max);

/**
 * What every query of a call is asked with: the administrator's stored defaults, else the server's
 * (core/webSearch/searchCall.mts). The model does not choose the depth of a search.
 */
/** @param {WebSearchArgs} args the call: a depth it carries only deepens the search */
async function serviceSettings(args) {
    /** @type {{ mode?: string, web_fast?: Record<string, string>, web?: Record<string, string>, include_citations?: boolean }} */
    let defaults = {};
    try {
        defaults = (await configStore.getConfig('agent_search_defaults')) || {};
    } catch (cfgErr) {
        log.warn(`[AgentSearch] Config lookup failed (agent_search_defaults), using built-in defaults: ${/** @type {Error} */ (cfgErr).message}`);
    }
    // WEB-ONLY: this tool has no agent context, so it cannot supply tenant_id/kb_ids and 'kb'/'auto' would 400 at
    // the search service. KB retrieval is the dedicated, context-aware KB_SEARCH_TOOLS path; a stored 'kb'/'auto'
    // default becomes a working web search.
    const isWebFast = defaults.mode === 'web_fast';
    const stored = (isWebFast ? defaults.web_fast : defaults.web) || {};
    const mostResults = isWebFast ? 20 : 10;
    const asked = (/** @type {unknown} */ v, /** @type {number} */ most) => clamp(parseInt(String(v ?? '')) || 0, 0, most);
    return {
        searchMode: isWebFast ? 'web_fast' : 'web',
        maxResults: Math.max(clamp(parseInt(stored.max_results) || (isWebFast ? 10 : defaultResults()), 1, mostResults), asked(args.max_results, mostResults)),
        // The service reads at least one page.
        fetchTopN: isWebFast ? 1 : Math.max(clamp(parseInt(stored.fetch_top_n) || defaultPages(), 1, 5), asked(args.fetch_top_n, 5)),
        maxTokens: parseInt(stored.max_tokens_markdown) || (isWebFast ? 1500 : defaultPageChars()),
        includeCitations: defaults.include_citations !== false,
        detailLevel: [args.detail_level, stored.detail_level].includes('highly_detailed') ? 'highly_detailed' : stored.detail_level || 'detailed',
    };
}

/** The headers of a request to the search service. @param {string | undefined} recency */
async function serviceHeaders(recency) {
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
    // `recency` goes as a header, not in the body: the hosted search service
    // forbids unknown body keys and has no period filter; this server's own
    // search route (routes/search.js) reads the header.
    if (recency && RECENCY_VALUES.includes(recency)) headers['X-Search-Recency'] = recency;
    // The search service's own key; the shared sidecar key only while it is not set (routes/search.js).
    const apiKey = process.env.SEARCH_API_KEY || process.env.SERVICES_API_KEY;
    if (apiKey) headers['X-API-Key'] = apiKey;
    return headers;
}

/**
 * One query asked of the search service: its answer with the pictures kept, or `failure`, the `{ error }` object
 * a tool caller reads as a failed search.
 * @param {string} query
 * @param {{ fetchUrl: string, headers: Record<string, string>, timeoutMs: number, settings: Awaited<ReturnType<typeof serviceSettings>> }} request
 * @param {SearchContext} ctx
 * @returns {Promise<import('./searchServiceAnswer.mts').ServiceSearch & { failure?: Record<string, unknown> }>}
 */
async function askService(query, { fetchUrl, headers, timeoutMs, settings }, ctx) {
    const { searchMode } = settings;
    /** @param {Record<string, unknown>} failure @param {string} [error] */
    const failed = (failure, error) => ({ query, modeUsed: searchMode, results: [], data: {}, failure, ...(error ? { error } : {}) });
    const payload = {
        query,
        mode: searchMode,
        web: { max_results: settings.maxResults, fetch_top_n: settings.fetchTopN },
        response: { include_citations: settings.includeCitations, max_tokens_markdown: settings.maxTokens, detail_level: settings.detailLevel },
    };
    try {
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
            log.error(`[AgentSearch] ERROR: HTTP ${response.status} from ${fetchUrl}, body of ${text.length} chars`);
            throw new Error(`Agent Search API error (${response.status}): ${text}`);
        }
        const data = /** @type {ServiceResponse} */ (await response.json());
        const results = Array.isArray(data.results) ? data.results : [];
        log.info(`[AgentSearch] Found ${results.length} results (mode=${data.mode_used})`);
        const modeUsed = data.mode_used || searchMode;
        // Empty-results path: don't return a "successful" markdown wrapper
        // with 0 results — the model reads that as "search worked, nothing
        // exists" and writes a polished apology to the user. Surface it as a
        // recoverable error instead so the model retries with different
        // keywords or surfaces the failure honestly.
        if (results.length === 0) {
            log.warn(`[AgentSearch] Empty results for a query of ${query.length} chars (mode=${searchMode}). Upstream response keys: [${Object.keys(data || {}).join(',')}]. Possible causes: search service returned no hits, Serper quota exhausted, or response shape mismatch.`);
            return failed({
                error: `Search returned 0 results for "${query}".`,
                noResults: true,
                hint: 'The web search service is reachable but produced no hits; this is usually transient (rate limit, upstream service issue, or overly narrow query). Try: (1) a shorter or differently-worded query, (2) searching in English instead of the user\'s language, or (3) reporting that current news could not be retrieved if multiple retries fail. Do NOT fabricate sources or article content.',
                results_count: 0,
                query,
                mode_used: modeUsed,
            });
        }
        const images = searchMode === 'web' ? await keepServiceImages(results, data, ctx) : new Map();
        return { query, modeUsed, results, data, images };
    } catch (err) {
        log.error(`[AgentSearch] ERROR: ${/** @type {Error} */ (err).message}`);
        log.error(`[AgentSearch] Stack:`, /** @type {Error} */ (err).stack);
        const failure = searchFailure(err, timeoutMs);
        return failed(failure, failure.error.slice('Search failed: '.length));
    }
}

/**
 * The web results card of one answered query, handed to the chat that asked for one.
 * @param {import('./searchServiceAnswer.mts').ServiceSearch} search @param {SearchContext} ctx
 */
function handServiceCard(search, ctx) {
    if (!ctx.onResults) return;
    const { query, modeUsed, results, data } = search;
    const images = search.images || new Map();
    const card = cardFromService({ query, modeUsed, results, data, images });
    // The hits still without a picture: their page's own, after the text and for the card only; with it, the icons of the sites.
    const later = modeUsed === 'web' ? servicePicturesLater(results, images, ctx) : null;
    handCard(ctx.onResults, card, cardLater(card, later, cardIconsLater(card, { owner: ctx.imageOwner, deps: ctx.imageDeps })));
}

/**
 * A web search through the search service: every query of the call asked at the same time, each on its own, and
 * answered as one markdown result. A query that fails or finds nothing does not cost the others their answer.
 * @param {string} toolName
 * @param {WebSearchArgs} args
 * @param {SearchContext} [ctx]
 */
async function executeAgentSearchTool(toolName, args, ctx = {}) {
    const apiUrl = await serviceUrl();
    if (!apiUrl) {
        log.error('[AgentSearch] ERROR: No search URL configured — set SEARCH_SERVICE_URL env var or agent_search_url in Admin → AI Config');
        return { error: 'Agent Search URL not configured. Set SEARCH_SERVICE_URL env var or configure it in Admin → AI configuration → Search & retrieval.' };
    }
    if (toolName !== 'agent_search') {
        return { error: `Unknown Agent Search tool: ${toolName}` };
    }
    const queries = searchQueries(args);
    if (!queries.length) return { error: 'query is required' };

    const settings = await serviceSettings(args);
    log.info(`[AgentSearch] Searching: ${queries.length} quer${queries.length === 1 ? 'y' : 'ies'} of ${queries.map((q) => q.length).join('+')} chars (mode=${settings.searchMode}, max=${settings.maxResults}, fetch=${settings.fetchTopN}, detail=${settings.detailLevel})`);
    log.info(`[AgentSearch] Config — includeCitations=${settings.includeCitations}, maxTokens=${settings.maxTokens}`);
    const request = { fetchUrl: `${apiUrl}/tools/search`, headers: await serviceHeaders(args.recency), timeoutMs: searchTimeoutMs(), settings };
    log.info(`[AgentSearch] POST ${request.fetchUrl}`);

    const searches = await Promise.all(queries.map((query) => askService(query, request, ctx)));
    const answered = searches.filter((s) => s.results.length > 0);
    // Nothing found at all: the failure of the first query, as a single search reports it.
    if (!answered.length) return searches[0].failure;
    const markdown = serviceMarkdownOf(searches, settings.maxTokens);
    for (const search of answered) handServiceCard(search, ctx);
    return markdown;
}

/** @param {string} toolName */
function isAgentSearchTool(toolName) {
    return toolName === 'agent_search';
}

/**
 * Mode "images": every query of the call gets its own pictures, in one answer; the first failure when none found any.
 * @param {WebSearchArgs} args
 * @param {SearchContext} ctx
 * @param {(args: WebSearchArgs, ctx: SearchContext) => Promise<unknown>} imageSearch
 */
async function picturesFor(args, ctx, imageSearch) {
    const queries = searchQueries(args);
    const depth = args.max_results === undefined ? {} : { max_results: args.max_results }; // a pinned number of pictures goes with every query
    const found = await Promise.all((queries.length ? queries : ['']).map((query) => imageSearch({ query, mode: 'images', ...depth }, ctx)));
    const answered = found.filter((answer) => typeof answer === 'string');
    return answered.length ? answered.join('\n\n') : found[0];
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
        return await picturesFor(args, ctx, deps.imageSearch || require('./imageSearch.mts').executeImageSearch);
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
