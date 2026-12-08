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
 * One call carries one to four queries (core/webSearch/searchCall.mts). They are searched at the same time and
 * answered as one result; a page Google lists for two of them belongs to the query that ranks it best, so it is
 * listed once and read once. Per query:
 *   1. Google's hits through Serper (./serperSearch.js), with the answer box and
 *      knowledge panel Google shows above them and the date it shows per hit;
 *      `recency` narrows the hits to the last day, week, month or year.
 *   2. The top pages fetched in parallel within one deadline, plus one spare so a
 *      slow site is passed over (./nodeSearchPages.mts, core/webSearch/pageFetch.js):
 *      the main content as text with its headings, lists and tables, in the
 *      page's own charset, its publication date, and a PDF read as text. A page
 *      not in by the deadline keeps its snippet. A query Google answers itself
 *      (a direct answer in the answer box, not a quoted passage) has no page read:
 *      a quick answer stays quick.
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
 *      answer is stored with them. For a chat that takes the card, the icons of
 *      the sources' sites come with that update (core/webSearch/siteIcons.mts).
 * An answer is kept for a few minutes per call, so a repeated call costs no
 * Serper credit and no fetches. Next to the markdown each query makes the card
 * the chat draws under "Web results" (core/webSearch/searchCard.mts), handed to
 * `deps.onResults`; a cached or shared call hands them over too.
 *
 * How deep a search goes (results, pages read, characters per page) and the
 * markdown the model reads: ./nodeSearchFormat.mts. Result shape mirrors
 * agentSearchTools (markdown with numbered sources), so agents see no difference.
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
const { canKeepImages } = require('../core/webSearch/webImages.mts');
const { searchQueries } = require('../core/webSearch/searchCall.mts');
const { samePageKey } = require('../core/webSearch/pageKey.mts');
const { searchSettings, formatResults, noResults } = require('./nodeSearchFormat.mts');
const { rankSearch, passageScorer, applyRerank, fuseWithSearchOrder, normalizeBaseUrl, cleanError } = require('./nodeSearchRanking');
const { cardFromPipeline, handCard } = require('../core/webSearch/searchCard.mts');
const { cardIconsLater, cardLater } = require('../core/webSearch/cardLater.mts');
const { startPictures, picturesAfterText, stageTimer } = require('./nodeSearchPictures.mts');

/** Once the text is ready, how much longer the answer waits for pictures still on their way. */
const IMAGE_GRACE_MS = 300;
const RESULT_CACHE = createTtlCache({ ttlMs: envInt('WEB_SEARCH_CACHE_TTL_MS', 10 * 60 * 1000, { min: 0 }), max: 200 });
/**
 * What one call gives: the result the model reads and, per query that found something, the card the chat draws
 * with the promise of its update with the pictures that came after the text (null: none came).
 * @typedef {{ card: import('../core/webSearch/searchCard.mts').WebSearchCard,
 *   later: Promise<import('../core/webSearch/searchCard.mts').WebSearchCard | null> | null }} QueryCard
 * @typedef {{ result: unknown, cards: QueryCard[] }} SearchOutcome
 * @typedef {Map<string, import('../core/webSearch/webImages.mts').StoredImage>} KeptImages
 */
/** @type {Map<string, Promise<SearchOutcome>>} calls under way, by the same key as the cache */
const IN_FLIGHT = new Map();

/**
 * One search hit, enriched along the way.
 * @typedef {import('./serperSearch').SerpHit & { content?: string, excerpt?: string, markdown?: string, score?: number,
 *   published?: string, siteName?: string, kind?: string, pageImage?: string, pageIcon?: string,
 *   keptImage?: import('../core/webSearch/webImages.mts').StoredImage }} SearchResult
 * @typedef {import('./nodeSearchFormat.mts').AgentSearchDefaults} AgentSearchDefaults
 * @typedef {import('./nodeSearchFormat.mts').SearchSettings} SearchSettings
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

// ─── The pipeline ────────────────────────────────────────────────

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
 * @param {string} query @param {SearchResult[]} hits @param {SearchSettings} settings
 * @param {{ rerank: InferenceEntry, cleanup: InferenceEntry }} targets
 * @param {{ fetchPage: typeof fetchPageText, images: import('../core/webSearch/webImages.mts').ImageCollector,
 *   late: import('../core/webSearch/latePictures.mts').LatePictures, imageDeadline: number, pageDeadline: number, timer: import('./nodeSearchPictures.mts').StageTimer }} deps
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

/** The Serper key: the admin's (AI Config), else SERPER_API_KEY. */
async function serperKey() {
    return (await configStore.getSecret('serper_api_key')) || process.env.SERPER_API_KEY || '';
}

/**
 * @typedef {{ fetchPage?: typeof fetchPageText, search?: typeof serperSearch, now?: () => Date,
 *   imageOwner?: import('../core/webSearch/webImages.mts').ImageOwner | null,
 *   imageDeps?: import('../core/webSearch/latePictures.mts').LateDeps & import('../core/webSearch/siteIcons.mts').IconDeps,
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
 * What the queries of one call share: the inference targets and the Serper key.
 * @param {SearchDeps & { apiKey?: string }} deps
 */
async function pipelineBase(deps) {
    // No hard failure without an embedding model: the shared dispatcher falls back
    // to a CPU embedder, and without any score the hits keep Google's order.
    return { targets: await resolveInferenceTargetsWithSecrets(), apiKey: deps.apiKey || await serperKey() };
}

/**
 * Step 1 for one query: Google's hits, timed.
 * @param {string} query @param {SearchSettings} settings
 * @param {Awaited<ReturnType<typeof pipelineBase>>} base @param {SearchDeps} deps
 */
async function findHits(query, settings, base, deps) {
    const timer = stageTimer();
    const serp = await (deps.search || serperSearch)({ query, num: settings.maxResults, recency: settings.recency }, { apiKey: base.apiKey });
    timer.lap('serper');
    return { query, serp, timer };
}

/**
 * The pipeline after Google's hits: `hits` are the ones this query lists (a copy the pipeline may write on).
 * @param {Awaited<ReturnType<typeof findHits>>} found @param {SearchResult[]} hits @param {SearchSettings} settings
 * @param {Awaited<ReturnType<typeof pipelineBase>>} base @param {SearchDeps} deps
 */
async function readHits(found, hits, settings, base, deps) {
    const { query, serp, timer } = found;
    if (hits.length === 0) return { results: [], serp, knowledgeImage: null };
    // Google's own direct answer needs no page behind it: the lookup stays as quick as Google was. A passage
    // Google quotes from one page is not that: the pages are read as usual.
    const reading = serp.answer?.direct ? { ...settings, fetchTopN: 0 } : settings;
    const deadlineMs = searchDeadlineMs();
    const pageDeadline = deadlineMs > 0 ? Date.now() + deadlineMs : 0;
    const pictures = startPictures(serp, hits, reading, deps);
    const { images, late, imageDeadline } = pictures;
    const results = await enrich(query, hits, reading, base.targets, { fetchPage: deps.fetchPage || fetchPageText, images, late, imageDeadline, pageDeadline, timer });
    const kept = await images.settle(Date.now() + IMAGE_GRACE_MS);
    timer.lap('pictures');
    timer.lap('total');
    for (const r of results) {
        const image = kept.get(r.url);
        if (image) r.keptImage = image;
    }
    const later = pictures.keepsLate ? picturesAfterText(results, pictures, timer, kept.size, (line) => log.info(line)) : null;
    if (!later) log.info(timer.line(kept.size));
    return { results, serp, knowledgeImage: kept.get('knowledge') || null, later };
}

/**
 * @param {string} query @param {SearchSettings} settings @param {SearchDeps & { apiKey?: string }} deps
 */
async function runPipeline(query, settings, deps) {
    const base = await pipelineBase(deps);
    const found = await findHits(query, settings, base, deps);
    return readHits(found, found.serp.hits.map((h) => ({ ...h })), settings, base, deps);
}

/**
 * Which query lists each page of a call: the one that ranks it best (the earlier query when they rank it the same).
 * @param {Array<{ serp: { hits: SearchResult[] } } | { error: string }>} found
 * @returns {Map<string, number>} the page key (core/webSearch/pageKey.mts) and the index of its query
 */
function pageOwners(found) {
    /** @type {Map<string, { query: number, place: number }>} */
    const best = new Map();
    found.forEach((f, query) => {
        if ('error' in f) return;
        f.serp.hits.forEach((h, place) => {
            const key = samePageKey(h.url) || h.url;
            const held = best.get(key);
            if (!held || place < held.place) best.set(key, { query, place });
        });
    });
    return new Map([...best].map(([key, held]) => [key, held.query]));
}

/**
 * Every query of a call, searched at the same time: first Google's hits for all of them, then the pages. A page
 * two queries list is read and listed once, under the query that ranks it best; the other query keeps it as a
 * source of its card (`also`). A query that fails or finds nothing does not cost the others their answer.
 * @param {string[]} queries @param {SearchSettings} settings @param {SearchDeps} deps
 * @returns {Promise<Array<import('./nodeSearchFormat.mts').QuerySearch & { later?: Promise<KeptImages> | null }>>}
 */
async function searchTogether(queries, settings, deps) {
    /** @param {unknown} err */
    const failed = (err) => ({ error: /** @type {Error} */ (err).message });
    const base = await pipelineBase(deps).catch(failed);
    if ('error' in base) return queries.map((query) => ({ query, results: [], error: base.error }));
    const found = await Promise.all(queries.map((query) => findHits(query, settings, base, deps).catch(failed)));
    const owners = pageOwners(found);
    /** @param {SearchResult} h @param {number} i */
    const isOwn = (h, i) => owners.get(samePageKey(h.url) || h.url) === i;
    return Promise.all(found.map(async (f, i) => {
        if ('error' in f) return { query: queries[i], results: [], error: f.error };
        const also = f.serp.hits.filter((h) => !isOwn(h, i)).map((h) => ({ ...h }));
        const read = await readHits(f, f.serp.hits.filter((h) => isOwn(h, i)).map((h) => ({ ...h })), settings, base, deps).catch(failed);
        return 'error' in read ? { query: f.query, results: [], error: read.error } : { query: f.query, ...read, also };
    }));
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
    const queries = searchQueries(args);
    if (!queries.length) return { error: 'query is required' };

    const settings = searchSettings(args || {}, await storedDefaults());
    // The kept pictures are the member's own files: an answer with them is that member's.
    const imageOwner = canKeepImages(deps.imageOwner) ? deps.imageOwner.userId : '-';
    const cacheKey = JSON.stringify([queries.map((q) => q.toLowerCase()), settings.searchMode, settings.maxResults, settings.fetchTopN, settings.budget, settings.recency, imageOwner]);
    /** @param {SearchOutcome} outcome */
    const delivered = (outcome) => {
        for (const c of outcome.cards) handCard(deps.onResults, c.card, c.later);
        return outcome.result;
    };
    const cached = /** @type {SearchOutcome | undefined} */ (RESULT_CACHE.get(cacheKey));
    if (cached) return delivered(cached);
    // The same call already under way (the model asked it twice in one turn): wait for that one.
    const pending = IN_FLIGHT.get(cacheKey);
    if (pending) return delivered(await pending);
    const running = searchCall(queries, settings, cacheKey, deps).finally(() => IN_FLIGHT.delete(cacheKey));
    IN_FLIGHT.set(cacheKey, running);
    return delivered(await running);
}

/**
 * The card of one query, with the promise of its update once the late pictures and the icons of its sites are in.
 * @param {Awaited<ReturnType<typeof searchTogether>>[number]} search @param {SearchSettings} settings @param {Date} now
 * @param {SearchDeps} deps
 * @returns {QueryCard}
 */
function queryCard(search, settings, now, deps) {
    // The card keeps every page its query found, also the ones the result lists under another query of the call.
    const results = [...search.results, ...(search.also || [])];
    const card = cardFromPipeline({ query: search.query, settings, results, serp: search.serp, knowledgeImage: search.knowledgeImage, now });
    /** @type {QueryCard} */
    const entry = { card, later: null };
    // Icons only where a chat takes the card: nobody else would show them.
    const icons = deps.onResults ? cardIconsLater(card, { owner: deps.imageOwner, pages: results, deps: deps.imageDeps }) : null;
    // The update is the cached card too, so the same call again shows the pictures and icons at once.
    entry.later = cardLater(card, search.later, icons, (updated) => { entry.card = updated; });
    return entry;
}

/**
 * @param {string[]} queries @param {SearchSettings} settings @param {string} cacheKey @param {SearchDeps} deps
 * @returns {Promise<SearchOutcome>}
 */
async function searchCall(queries, settings, cacheKey, deps) {
    log.info(`[NodeSearch] ${queries.length} quer${queries.length === 1 ? 'y' : 'ies'} of ${queries.map((q) => q.length).join('+')} chars mode=${settings.searchMode} max=${settings.maxResults} fetch=${settings.fetchTopN} detail=${settings.detailLevel} recency=${settings.recency || '-'}`);

    const searches = await searchTogether(queries, settings, deps);
    const answered = searches.filter((s) => s.results.length > 0 || (s.also || []).length > 0);
    if (!answered.length) {
        const error = searches.every((s) => s.error) ? searches[0].error : null;
        return { result: error ? `Search failed: ${error}` : noResults(queries, settings.searchMode), cards: [] };
    }
    const now = deps.now ? deps.now() : new Date();
    /** @type {SearchOutcome} */
    const outcome = {
        result: formatResults({ searches, settings, today: now.toISOString().slice(0, 10) }),
        cards: answered.map((s) => queryCard(s, settings, now, deps)),
    };
    // A call with a query that failed or found nothing is asked again next time, not answered from here.
    return answered.length === searches.length ? RESULT_CACHE.set(cacheKey, outcome) : outcome;
}

module.exports = {
    executeNodeSearchTool,
    searchWeb,
    serperKey,
    PAGE_FETCH_TIMEOUT_MS,
    PAGE_BYTE_CAP,
    _internals: { searchSettings, fuseWithSearchOrder, formatResults, passageScorer, applyRerank, cache: RESULT_CACHE },
};
