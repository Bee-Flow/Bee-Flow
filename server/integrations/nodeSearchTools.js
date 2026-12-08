// @typecheck
/**
 * Node-Search Tools: the web search that needs no GPU.
 *
 * Parallel implementation to agentSearchTools.js (the GPU search service): the
 * whole pipeline runs inside this Node.js process on the CPU, with the
 * configured chat/embedding providers where the admin chose them. Selected when
 * the admin sets `search_provider = 'node-search'`, and the fallback of a
 * CPU-only install that has a Serper key but no search service.
 *
 * Per query:
 *   1. Google's hits through Serper (./serperSearch.js), with the answer box and
 *      knowledge panel Google shows above them and the date it shows per hit;
 *      `recency` narrows the hits to the last day, week, month or year.
 *   2. The top pages fetched in parallel within one deadline, plus one spare so a
 *      slow site is passed over (./nodeSearchPages.mts, core/webSearch/pageFetch.js):
 *      the main content as text with its headings, lists and tables, in the
 *      page's own charset, its publication date, and a PDF read as text. A page
 *      not in by the deadline keeps its snippet.
 *   3. Per page, the passages that answer the query (core/webSearch/passages.js):
 *      BM25, fused with the semantic score of the admin's rerank method (the
 *      embeddings by default, the CPU cross-encoder for `cpu`). The model reads
 *      the part of the page that matters instead of its first screen.
 *   4. The hits reranked on title, snippet and those passages (cosine, cpu,
 *      provider or disabled, as configured), fused with Google's own order
 *      (./nodeSearchRanking.js). Steps 3 and 4 share one semantic call for the
 *      whole search, which fails fast: without scores, BM25 and Google's order.
 *   5. Optionally a cleanup model condenses each page's passages
 *      (web_search_inference_config.cleanup).
 *   6. In "web" mode, for a member who may keep them, the pictures of the hits
 *      (Google's, else the page's og:image) and of the knowledge panel are
 *      downloaded alongside the pages, within their own short budget
 *      (WEB_SEARCH_IMAGE_BUDGET_MS), and kept as the member's own files
 *      (core/webSearch/webImages.mts): the model reads their own-origin address.
 *      A slow or failed picture is left out: once the text is ready the answer
 *      waits at most IMAGE_GRACE_MS for pictures.
 *   7. The pictures that are not in by then (core/webSearch/latePictures.mts):
 *      the ones still on their way, a page image that came after the picture
 *      budget, and, for a hit without any, the og:image of its page's head,
 *      read in parallel from the start. They never reach the text the model
 *      reads: the chat gets them as an update of the search's card, and the
 *      answer is stored with them.
 * An answer is kept for a few minutes per query, so a repeated call costs no
 * Serper credit and no fetches. Next to the markdown each search makes the card
 * the chat draws under "Web results" (core/webSearch/searchCard.mts), handed to
 * `deps.onResults`; a cached or shared search hands it over too.
 *
 * Result shape mirrors agentSearchTools (markdown with numbered sources), so
 * agents see no difference.
 */

const configStore = require('../stores/configStore');
const { resolveInferenceTargetsWithSecrets } = require('../core/llm/webSearchInferenceResolver');
const { getAdapter } = require('../core/providers');
const log = require('../telemetry/log');
const { fallback } = require('../utils/bestEffort');
const { envInt } = require('../utils/envNumber.mts');
const { createTtlCache } = require('../utils/ttlCache');
const { fetchPageText, PAGE_FETCH_TIMEOUT_MS, PAGE_BYTE_CAP } = require('../core/webSearch/pageFetch');
const { fetchTopPages, searchDeadlineMs, pagesAsked } = require('./nodeSearchPages.mts');
const { serperSearch, RECENCY_VALUES } = require('./serperSearch');
const { createImageCollector, canKeepImages, imagesPerSearch, webSearchImageBudgetMs, imageLine, IMAGE_USE_NOTE } = require('../core/webSearch/webImages.mts');
const { rankSearch, passageScorer, applyRerank, fuseWithSearchOrder, normalizeBaseUrl, cleanError } = require('./nodeSearchRanking');
const { cardFromPipeline, handCard, withPictures } = require('../core/webSearch/searchCard.mts');
const { createLatePictures } = require('../core/webSearch/latePictures.mts');

/** Once the text is ready, how much longer the answer waits for pictures still on their way. */
const IMAGE_GRACE_MS = 300;
const RESULT_CACHE = createTtlCache({ ttlMs: envInt('WEB_SEARCH_CACHE_TTL_MS', 10 * 60 * 1000, { min: 0 }), max: 200 });
/**
 * What one search gives: the result the model reads, the card the chat draws (none for a failed search), and the
 * promise of that card's update with the pictures that came after the text (null: none came).
 * @typedef {{ result: unknown, card: import('../core/webSearch/searchCard.mts').WebSearchCard | null,
 *   later?: Promise<import('../core/webSearch/searchCard.mts').WebSearchCard | null> | null }} SearchOutcome
 * @typedef {Map<string, import('../core/webSearch/webImages.mts').StoredImage>} KeptImages
 */
/** @type {Map<string, Promise<SearchOutcome>>} searches under way, by the same key as the cache */
const IN_FLIGHT = new Map();
const RECENCY_LABELS = { day: 'past 24 hours', week: 'past week', month: 'past month', year: 'past year' };

/**
 * One search hit, enriched along the way.
 * @typedef {import('./serperSearch').SerpHit & { content?: string, excerpt?: string, markdown?: string, score?: number,
 *   published?: string, siteName?: string, kind?: string, pageImage?: string,
 *   keptImage?: import('../core/webSearch/webImages.mts').StoredImage }} SearchResult
 * @typedef {{ max_results?: string, fetch_top_n?: string, detail_level?: string, max_tokens_markdown?: string }} SearchModeDefaults
 * @typedef {{ mode?: string, web?: SearchModeDefaults, web_fast?: SearchModeDefaults }} AgentSearchDefaults
 * @typedef {import('../core/llm/webSearchInferenceResolver').InferenceEntry} InferenceEntry
 * @typedef {import('../core/webSearch/passages').SemanticScore} SemanticScore
 */

// ─── Cleanup (passages -> compact markdown via configured chat model) ─

async function cleanupPage(cleanupTarget, query, page) {
    if (!cleanupTarget?.providerId || !cleanupTarget?.modelId || !cleanupTarget.endpoint) return null;
    const adapter = getAdapter(cleanupTarget.providerType, cleanupTarget.endpoint);
    const baseUrl = normalizeBaseUrl(cleanupTarget.endpoint);
    const source = (page.excerpt || page.content || '').slice(0, 12000);
    const messages = [
        { role: 'system', content: 'Condense these passages of a web page into compact, agent-readable markdown that preserves the facts relevant to the query. Keep numbers, names, dates, and direct quotes verbatim. No preamble.' },
        { role: 'user', content: `Query: ${query}\n\nURL: ${page.url}\n\nPassages:\n${source}` },
    ];
    try {
        // Best effort, all pages in parallel: a short timeout and no retries keep
        // a slow page from holding back the search; a late page keeps its excerpt.
        const out = await adapter.chat(cleanupTarget.apiKey, baseUrl, cleanupTarget.modelId, messages, {
            temperature: 0.1,
            maxTokens: 700,
            reasoningEffort: 'none',
            timeoutMs: envInt('WEB_SEARCH_CLEANUP_TIMEOUT_MS', 4000, { min: 500 }),
            retries: { strategy: 'none' },
        });
        return (out.content || '').trim() || null;
    } catch (err) {
        log.warn(`[NodeSearch] cleanup failed for ${page.url}: ${cleanError(err)}`);
        return null;
    }
}

// ─── Settings and output ─────────────────────────────────────────

/**
 * @param {Record<string, any>} args @param {AgentSearchDefaults} defaults
 */
function searchSettings(args, defaults) {
    const { mode, max_results, fetch_top_n, detail_level, recency } = args;
    const searchMode = ['web', 'web_fast', 'kb', 'auto'].includes(mode) ? mode : (defaults.mode || 'web');
    if (searchMode === 'kb' || searchMode === 'auto') {
        // KB-only / KB-first paths require the GPU service. Fall back to plain web.
        log.warn(`[NodeSearch] mode=${searchMode} not supported by node-search; using 'web' instead`);
    }
    const isWebFast = searchMode === 'web_fast';
    const modeDefaults = (isWebFast ? defaults.web_fast : defaults.web) || {};
    const maxResults = Math.min(Math.max(parseInt(max_results) || parseInt(modeDefaults.max_results) || (isWebFast ? 10 : 5), 1), isWebFast ? 20 : 10);
    const fetchTopN = isWebFast ? 0 : Math.min(Math.max(parseInt(fetch_top_n) || parseInt(modeDefaults.fetch_top_n) || 2, 1), 5);
    const detailLevel = ['basic', 'detailed', 'highly_detailed'].includes(detail_level) ? detail_level : (modeDefaults.detail_level || 'detailed');
    const maxChars = parseInt(modeDefaults.max_tokens_markdown) || (isWebFast ? 1500 : 2000);
    const budget = detailLevel === 'basic' ? Math.min(700, maxChars) : detailLevel === 'highly_detailed' ? Math.max(maxChars * 2, 4500) : maxChars;
    return {
        searchMode, isWebFast, maxResults, fetchTopN, detailLevel, budget,
        recency: RECENCY_VALUES.includes(recency) ? recency : null,
    };
}

/** @param {SearchResult} r */
function resultLine(r) {
    const facts = [r.siteName || r.host, r.published ? `published ${r.published}` : r.date, r.kind === 'pdf' ? 'PDF' : ''].filter(Boolean);
    const score = typeof r.score === 'number' ? ` (relevance: ${Math.round(Math.max(0, Math.min(1, r.score)) * 100)}%)` : '';
    return `${facts.length ? `*${facts.join(' · ')}*` : ''}${score}`;
}

/**
 * @param {{ query: string, settings: ReturnType<typeof searchSettings>, results: SearchResult[],
 *   serp: import('./serperSearch').SerpResponse, today: string, knowledgeImage?: import('../core/webSearch/webImages.mts').StoredImage | null }} parts
 */
function formatResults({ query, settings, results, serp, today, knowledgeImage = null }) {
    const head = [`**Mode:** ${settings.searchMode} (cloud)`, `**Results:** ${results.length}`, `**Searched:** ${today}`];
    if (settings.recency) head.push(`**Period:** ${RECENCY_LABELS[settings.recency]}`);
    const featured = [];
    if (serp.answer) featured.push(`## Quick answer (Google)\n\n${serp.answer.text}${serp.answer.url ? `\n\nSource: [${serp.answer.title || serp.answer.url}](${serp.answer.url})` : ''}`);
    if (serp.knowledge) {
        const image = knowledgeImage ? `\n\n${imageLine(knowledgeImage)}` : '';
        featured.push(`## ${serp.knowledge.title || 'Knowledge panel'} (Google knowledge panel)\n\n${serp.knowledge.text}${serp.knowledge.url ? `\n\nSource: ${serp.knowledge.url}` : ''}${image}`);
    }
    const sections = results.map((r, i) => {
        const body = (r.markdown || r.excerpt || r.content || r.snippet || '').slice(0, Math.round(settings.budget * 1.5));
        const line = resultLine(r);
        const image = r.keptImage ? `${imageLine(r.keptImage)}\n` : '';
        return `### [${i + 1}. ${r.title}](${r.url})\n${line ? `${line}\n` : ''}${image}\n${body}`;
    });
    const sourcesList = results.map((r, i) => `[${i + 1}] [${r.title}](${r.url})`).join('\n');
    const related = serp.questions.length ? `\n\n**People also ask:** ${serp.questions.join(' · ')}` : '';
    const images = knowledgeImage || results.some((r) => r.keptImage) ? `\n\n> ${IMAGE_USE_NOTE}` : '';
    return `# Search Results for: "${query}"
${head.join(' | ')}

${featured.length ? `${featured.join('\n\n')}\n\n` : ''}---

${sections.join('\n\n---\n\n')}

---

## Sources
${sourcesList}${related}

> **IMPORTANT:** Only cite URLs listed above. Never invent URLs. Cite inline like [Source Title](url), or as the links of a card when you show the results as one. Mind the dates: a result without a recent date may be out of date.${images}`;
}

function noResults(query, searchMode) {
    return {
        error: `Search returned 0 results for "${query}".`,
        noResults: true,
        hint: 'Try a shorter or differently-worded query, or report that current information could not be retrieved. Do NOT fabricate sources.',
        results_count: 0,
        query,
        mode_used: searchMode,
    };
}

// ─── Public entry point ──────────────────────────────────────────

/** @returns {Promise<AgentSearchDefaults>} */
async function storedDefaults() {
    try {
        return (await configStore.getConfig('agent_search_defaults')) || {};
    } catch (err) {
        fallback('integrations/nodeSearchTools:executeNodeSearchTool', err); // no stored search defaults, use the built-in ones
        return {};
    }
}

/**
 * The pipeline after the hits are in: pages, passages, rerank, cleanup.
 * @param {string} query @param {SearchResult[]} hits @param {ReturnType<typeof searchSettings>} settings
 * @param {{ rerank: InferenceEntry, cleanup: InferenceEntry }} targets
 * @param {{ fetchPage: typeof fetchPageText, images: import('../core/webSearch/webImages.mts').ImageCollector,
 *   late: import('../core/webSearch/latePictures.mts').LatePictures, imageDeadline: number, pageDeadline: number, timer: StageTimer }} deps
 */
async function enrich(query, hits, settings, targets, deps) {
    const timer = deps.timer;
    let results = hits;
    if (settings.fetchTopN > 0) {
        timer.pages = await fetchTopPages(results, settings.fetchTopN, deps.fetchPage, { deadline: deps.pageDeadline });
        // A hit without Google's picture gets its page's own: with the first pictures while their budget lasts, else
        // after the text; a page that was asked but not read gets its head read after the text.
        const inTime = Date.now() < deps.imageDeadline;
        for (const r of results.slice(0, pagesAsked(settings.fetchTopN))) {
            if (r.image) continue;
            if (r.pageImage) (inTime ? deps.images : deps.late).add(r.url, [r.pageImage]);
            else if (!r.content) deps.late.readHead(r.url, r.url);
        }
    }
    timer.lap('pages');
    results = fuseWithSearchOrder(await rankSearch(targets, query, results, { budget: settings.budget }));
    timer.lap('rank');
    const cleanupTarget = targets.cleanup;
    if (cleanupTarget?.providerId && cleanupTarget?.modelId && cleanupTarget?.endpoint) {
        await Promise.all(results.filter((r) => r.excerpt || r.content).slice(0, settings.fetchTopN).map(async (r) => {
            const cleaned = await cleanupPage(cleanupTarget, query, r);
            if (cleaned) r.markdown = cleaned;
        }));
    }
    timer.lap('cleanup');
    return results;
}

/**
 * The time each stage of one search took, logged as one line: which stage is
 * slow on a given install. Counts only: no query text, no hosts.
 * @typedef {{ lap: (stage: string) => void, pages: import('./nodeSearchPages.mts').PageCounts | null,
 *   line: (kept: number, late?: import('../core/webSearch/latePictures.mts').LateCounts | null) => string }} StageTimer
 * @returns {StageTimer}
 */
function stageTimer() {
    const started = Date.now();
    let last = started;
    /** @type {Record<string, number>} */
    const ms = {};
    return {
        pages: null,
        lap(stage) {
            if (stage === 'total') {
                ms.total = Date.now() - started;
                return;
            }
            const now = Date.now();
            ms[stage] = now - last;
            last = now;
        },
        line(kept, late = null) {
            const p = this.pages || { ok: 0, failed: 0, late: 0 };
            const l = late || { reads: 0, found: 0, kept: 0, ms: 0 };
            return `[NodeSearch] timing serper=${ms.serper ?? 0}ms pages=${ms.pages ?? 0}ms (ok ${p.ok}, failed ${p.failed}, late ${p.late}) `
                + `rank=${ms.rank ?? 0}ms cleanup=${ms.cleanup ?? 0}ms pictures=${ms.pictures ?? 0}ms (kept ${kept}) total=${ms.total ?? 0}ms `
                + `late pictures=${l.ms}ms (heads read ${l.reads}, found ${l.found}, kept ${l.kept})`;
        },
    };
}

/** The Serper key: the admin's (AI Config), else SERPER_API_KEY. */
async function serperKey() {
    return (await configStore.getSecret('serper_api_key')) || process.env.SERPER_API_KEY || '';
}

/**
 * @typedef {{ fetchPage?: typeof fetchPageText, search?: typeof serperSearch, now?: () => Date,
 *   imageOwner?: import('../core/webSearch/webImages.mts').ImageOwner | null,
 *   imageDeps?: import('../core/webSearch/latePictures.mts').LateDeps,
 *   onResults?: ((card: import('../core/webSearch/searchCard.mts').WebSearchCard) => void) | null }} SearchDeps
 *   test seams, the member the pictures are kept for (none: no pictures), and who gets the web results card
 * @typedef {{ query: string, maxResults: number, fetchTopN: number, budget: number, recency?: string | null, apiKey?: string }} WebSearchRequest
 */

/**
 * The hits for a query, their pages read and their passages picked, ranked:
 * the whole pipeline without the markdown answer. The search route
 * (routes/search.js, the self-host default's search service) answers with it.
 * Throws when Serper fails or no key is set.
 * @param {WebSearchRequest} request @param {SearchDeps} [deps]
 * @returns {Promise<{ results: SearchResult[], serp: import('./serperSearch').SerpResponse,
 *   knowledgeImage: import('../core/webSearch/webImages.mts').StoredImage | null, later?: Promise<KeptImages> | null }>}
 */
async function searchWeb(request, deps = {}) {
    const settings = {
        searchMode: request.fetchTopN > 0 ? 'web' : 'web_fast', isWebFast: request.fetchTopN === 0,
        maxResults: request.maxResults, fetchTopN: request.fetchTopN, detailLevel: 'detailed', budget: request.budget,
        recency: request.recency && RECENCY_VALUES.includes(request.recency) ? request.recency : null,
    };
    return runPipeline(request.query, settings, { ...deps, apiKey: request.apiKey });
}

/**
 * @param {string} query @param {ReturnType<typeof searchSettings>} settings @param {SearchDeps & { apiKey?: string }} deps
 */
async function runPipeline(query, settings, deps) {
    const targets = await resolveInferenceTargetsWithSecrets();
    // No hard failure without an embedding model: the shared dispatcher falls back
    // to a CPU embedder, and without any score the hits keep Google's order.
    const apiKey = deps.apiKey || await serperKey();
    const timer = stageTimer();
    const serp = await (deps.search || serperSearch)({ query, num: settings.maxResults, recency: settings.recency }, { apiKey });
    timer.lap('serper');
    if (serp.hits.length === 0) return { results: [], serp, knowledgeImage: null };
    const hits = serp.hits.map((h) => ({ ...h }));
    const deadlineMs = searchDeadlineMs();
    const pageDeadline = deadlineMs > 0 ? Date.now() + deadlineMs : 0;
    const { images, late, imageDeadline, keepsLate } = startPictures(serp, hits, settings, deps);
    const results = await enrich(query, hits, settings, targets, { fetchPage: deps.fetchPage || fetchPageText, images, late, imageDeadline, pageDeadline, timer });
    const kept = await images.settle(Date.now() + IMAGE_GRACE_MS);
    timer.lap('pictures');
    timer.lap('total');
    for (const r of results) {
        const image = kept.get(r.url);
        if (image) r.keptImage = image;
    }
    const later = keepsLate ? picturesAfterText(results, images, late, timer, kept.size) : null;
    if (!later) log.info(timer.line(kept.size));
    return { results, serp, knowledgeImage: kept.get('knowledge') || null, later };
}

/**
 * The pictures of a search, started as soon as its hits are in. Only where pages are read ("web"): web_fast stays a
 * one-second lookup. The first ones have their own short budget, and the text never waits for them longer than a
 * grace; the rest (core/webSearch/latePictures.mts) come after the text, for the card only.
 * @param {import('./serperSearch').SerpResponse} serp @param {SearchResult[]} hits @param {ReturnType<typeof searchSettings>} settings
 * @param {SearchDeps} deps
 */
function startPictures(serp, hits, settings, deps) {
    const reading = settings.fetchTopN > 0;
    const keepsLate = reading && canKeepImages(deps.imageOwner);
    const imageDeadline = Date.now() + webSearchImageBudgetMs();
    const images = createImageCollector({ owner: deps.imageOwner, max: reading ? imagesPerSearch() : 0, deadline: imageDeadline, deps: deps.imageDeps });
    const late = createLatePictures({ owner: deps.imageOwner, deps: deps.imageDeps, enabled: keepsLate });
    if (serp.knowledge?.image) images.add('knowledge', [serp.knowledge.image]);
    for (const h of hits) if (h.image) images.add(h.url, [h.image]);
    // A hit whose page is not read and that has no picture of Google's: its page head, read alongside the pages.
    for (const h of hits.slice(pagesAsked(settings.fetchTopN))) if (!h.image) late.readHead(h.url, h.url);
    return { images, late, imageDeadline, keepsLate };
}

/**
 * The pictures of the hits that had none when the text was ready: the first pictures still on their way, and the late
 * ones (core/webSearch/latePictures.mts). Logs the search's timing line once they are in.
 * @param {SearchResult[]} results @param {import('../core/webSearch/webImages.mts').ImageCollector} images
 * @param {import('../core/webSearch/latePictures.mts').LatePictures} late @param {StageTimer} timer @param {number} keptFirst
 * @returns {Promise<KeptImages>}
 */
async function picturesAfterText(results, images, late, timer, keptFirst) {
    const [first, after] = await Promise.all([images.settle(), late.settle()]);
    /** @type {KeptImages} */
    const out = new Map();
    for (const r of results) {
        const image = r.keptImage ? null : first.get(r.url) || after.images.get(r.url);
        if (image) out.set(r.url, image);
    }
    log.info(timer.line(keptFirst, { ...after.counts, kept: out.size }));
    return out;
}

/**
 * @param {string} toolName
 * @param {Record<string, any>} args
 * @param {SearchDeps} [deps]
 */
async function executeNodeSearchTool(toolName, args, deps = {}) {
    if (toolName !== 'agent_search') {
        return { error: `Unknown search tool: ${toolName}` };
    }
    const query = String(args?.query || '').trim();
    if (!query) return { error: 'query is required' };

    const settings = searchSettings(args || {}, await storedDefaults());
    // The kept pictures are the member's own files: an answer with them is that member's.
    const imageOwner = canKeepImages(deps.imageOwner) ? deps.imageOwner.userId : '-';
    const cacheKey = JSON.stringify([query.toLowerCase(), settings.searchMode, settings.maxResults, settings.fetchTopN, settings.detailLevel, settings.recency, imageOwner]);
    /** @param {SearchOutcome} outcome */
    const delivered = (outcome) => {
        handCard(deps.onResults, outcome.card, outcome.later);
        return outcome.result;
    };
    const cached = /** @type {SearchOutcome | undefined} */ (RESULT_CACHE.get(cacheKey));
    if (cached) return delivered(cached);
    // The same search already under way (the model asked it twice in one turn): wait for that one.
    const pending = IN_FLIGHT.get(cacheKey);
    if (pending) return delivered(await pending);
    const running = searchOnce(query, settings, cacheKey, deps).finally(() => IN_FLIGHT.delete(cacheKey));
    IN_FLIGHT.set(cacheKey, running);
    return delivered(await running);
}

/**
 * @param {string} query @param {ReturnType<typeof searchSettings>} settings @param {string} cacheKey @param {SearchDeps} deps
 * @returns {Promise<SearchOutcome>}
 */
async function searchOnce(query, settings, cacheKey, deps) {
    log.info(`[NodeSearch] query ${query.length} chars mode=${settings.searchMode} max=${settings.maxResults} fetch=${settings.fetchTopN} detail=${settings.detailLevel} recency=${settings.recency || '-'}`);

    let found;
    try {
        found = await runPipeline(query, settings, deps);
    } catch (err) {
        return { result: `Search failed: ${/** @type {Error} */ (err).message}`, card: null };
    }
    if (found.results.length === 0) return { result: noResults(query, settings.searchMode), card: null };
    const now = deps.now ? deps.now() : new Date();
    const today = now.toISOString().slice(0, 10);
    const result = formatResults({ query, settings, results: found.results, serp: found.serp, today, knowledgeImage: found.knowledgeImage });
    const card = cardFromPipeline({ query, settings, results: found.results, serp: found.serp, knowledgeImage: found.knowledgeImage, now });
    /** @type {SearchOutcome} */
    const outcome = { result, card, later: null };
    if (found.later) {
        // The update is the cached card too, so the same search again shows the pictures at once.
        outcome.later = found.later.then((images) => {
            const updated = withPictures(card, images);
            if (updated === card) return null;
            outcome.card = updated;
            return updated;
        }, (err) => fallback('integrations/nodeSearchTools:later', err, null));
    }
    return RESULT_CACHE.set(cacheKey, outcome);
}

module.exports = {
    executeNodeSearchTool,
    searchWeb,
    serperKey,
    PAGE_FETCH_TIMEOUT_MS,
    PAGE_BYTE_CAP,
    _internals: { searchSettings, fuseWithSearchOrder, formatResults, passageScorer, applyRerank, cache: RESULT_CACHE },
};
