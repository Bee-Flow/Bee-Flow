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

CITATION RULES:
• ALWAYS cite sources from the search results — NEVER invent URLs
• Use inline citations naturally: "It's 15°C in Amsterdam ([Weeronline](https://weeronline.nl/...))."
• Use the link of the result a fact came from as its citation; mention the date when it matters (results show the publication date where known)
• End with a "**Sources**" section listing all used sources as numbered markdown links`,
            parameters: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        description: 'Short Google-style search query, 2-6 words. Use the language most likely to yield good results.'
                    },
                    mode: {
                        type: 'string',
                        enum: ['web', 'web_fast'],
                        description: 'web = full page content (default, best quality), web_fast = snippets only (only for trivial single-fact lookups)'
                    },
                    max_results: {
                        type: 'integer',
                        description: 'Number of results to return (1-10). Default 5. Use 3 for quick lookups, 8-10 for thorough research.'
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
 * @typedef {{ title?: string, url?: string, score?: number, markdown?: string,
 *   metadata?: { published?: string | null, site?: string | null, kind?: string | null } }} ServiceResult
 * @typedef {{ title?: string, text?: string, url?: string }} ServiceAnswer
 * @typedef {{ results?: ServiceResult[], mode_used?: string, answer?: ServiceAnswer | null,
 *   knowledge?: ServiceAnswer | null, related_questions?: string[] }} ServiceResponse
 */

/** @param {string} label @param {ServiceAnswer | null | undefined} a */
function answerBlock(label, a) {
    if (!a || !a.text) return '';
    const from = a.url ? ` ([source](${a.url}))` : '';
    return `**${label}${a.title ? `: ${a.title}` : ''}**${from}\n${a.text}`;
}

/**
 * The service's answer as the markdown the model reads. Google's answer box,
 * knowledge panel, the date and site per hit and related questions come from
 * this server's own search route (routes/search.js); the hosted search service
 * sends only the hits, and then the answer is just those.
 * @param {{ query: string, modeUsed: string, results: ServiceResult[], maxTokens: number, data: ServiceResponse }} answer
 */
function serviceMarkdown({ query, modeUsed, results, maxTokens, data }) {
    const featured = [answerBlock('Quick answer (Google)', data.answer), answerBlock('About', data.knowledge)].filter(Boolean);
    const sections = results.map((r, i) => {
        const title = r.title || 'Untitled';
        const url = r.url || '';
        const score = typeof r.score === 'number' ? Math.round(r.score * 100) : '';
        const meta = [r.metadata?.site, r.metadata?.published, r.metadata?.kind === 'pdf' ? 'PDF' : ''].filter(Boolean).join(' · ');
        const content = r.markdown ? r.markdown.substring(0, maxTokens) : '';
        const header = url ? `### [${i + 1}. ${title}](${url})` : `### ${i + 1}. ${title}`;
        return `${header}${score ? ` (relevance: ${score}%)` : ''}${meta ? `\n*${meta}*` : ''}\n\n${content}`;
    });
    const sourcesList = results.map((r, i) => {
        const title = r.title || 'Untitled';
        return r.url ? `[${i + 1}] [${title}](${r.url})` : `[${i + 1}] ${title}`;
    }).join('\n');
    const questions = Array.isArray(data.related_questions) ? data.related_questions.filter((q) => typeof q === 'string' && q) : [];
    const related = questions.length ? `\n\n**People also ask:** ${questions.join(' · ')}` : '';
    return `# Search Results for: "${query}"
**Mode:** ${modeUsed} | **Results:** ${results.length}

---

${featured.length ? `${featured.join('\n\n')}\n\n---\n\n` : ''}${sections.join('\n\n---\n\n')}

---

## Sources
${sourcesList}${related}

> **IMPORTANT:** Only cite URLs listed above. Never invent URLs. Use inline citations like [Source Title](url).`;
}

/**
 * @param {string} toolName
 * @param {WebSearchArgs} args
 */
async function executeAgentSearchTool(toolName, args) {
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

        return serviceMarkdown({ query: String(query), modeUsed: data.mode_used || searchMode, results, maxTokens, data });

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
 * @param {string} toolName
 * @param {WebSearchArgs} args
 * @param {{ status?: typeof webSearchProviderStatus, inProcessSearch?: (toolName: string, args: WebSearchArgs) => Promise<string>, serviceSearch?: typeof executeAgentSearchTool }} [deps]  test seams
 */
async function executeWebSearch(toolName, args, deps = {}) {
    let inProcess = false;
    try {
        inProcess = (await (deps.status || webSearchProviderStatus)()).inProcess;
    } catch (cfgErr) {
        log.warn(`[AgentSearch] provider routing failed, using service path: ${/** @type {Error} */ (cfgErr).message}`);
    }
    if (inProcess) return await (deps.inProcessSearch || require('./nodeSearchTools').executeNodeSearchTool)(toolName, args);
    return await (deps.serviceSearch || executeAgentSearchTool)(toolName, args);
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
