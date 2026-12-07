// @typecheck strict
'use strict';

/**
 * The web modes of this server's own search route (routes/search.js,
 * POST /api/search/tools/search) in the wire format of the Python search
 * service: what the pipeline of nodeSearchTools.js is asked, from the
 * Python-shaped body, and its answer in the shape the service's clients
 * (agentSearchTools.js among them) read. HTTP-free: the route passes the
 * recency header, the key and the search function.
 *
 *   searchServiceWeb(body, { recency, apiKey }, searchWeb)
 *     → { results, answer, knowledge, related_questions }
 *
 * Google's answer box, knowledge panel and related questions ride along at the
 * top level, and per hit its picture (`image`: Google's, else the page's
 * og:image; an https address or null): extra keys a client of the Python
 * service ignores. The picture is an address here, not a download: the client
 * (agentSearchTools.js) downloads it for the member it answers.
 */

/**
 * @typedef {import('./nodeSearchTools').SearchResult} SearchResult
 * @typedef {import('./nodeSearchTools').WebSearchRequest} WebSearchRequest
 * @typedef {import('./serperSearch').SerpResponse} SerpResponse
 * @typedef {(request: WebSearchRequest) => Promise<{ results: SearchResult[], serp: SerpResponse }>} SearchWeb
 * @typedef {{ query: string, mode?: string, web?: { max_results?: number, fetch_top_n?: unknown }, response?: unknown }} WireBody
 */

/**
 * A positive whole number from a leniently typed field, else `fallbackValue`.
 * @param {unknown} v @param {number} fallbackValue
 */
function positiveInt(v, fallbackValue) {
    const n = Number.parseInt(String(v ?? ''), 10);
    return Number.isFinite(n) && n > 0 ? n : fallbackValue;
}

/**
 * What the pipeline is asked. `fetch_top_n` and `response` are not policed by
 * the route's schema, so they are read leniently; `recency` arrives outside the
 * Python contract (the X-Search-Recency header).
 * @param {WireBody} body @param {{ recency?: string | null, apiKey: string }} opts
 * @returns {WebSearchRequest}
 */
function webRequestOf(body, { recency = null, apiKey }) {
    const response = /** @type {Record<string, unknown>} */ (body.response && typeof body.response === 'object' ? body.response : {});
    const maxChars = Math.min(positiveInt(response.max_tokens_markdown, 2000), 8000);
    const detail = response.detail_level;
    const budget = detail === 'basic' ? Math.min(700, maxChars) : detail === 'highly_detailed' ? Math.max(maxChars * 2, 4500) : maxChars;
    return {
        query: body.query,
        maxResults: body.web?.max_results || 5,
        fetchTopN: body.mode === 'web_fast' ? 0 : Math.min(positiveInt(body.web?.fetch_top_n, 3), 5),
        budget,
        recency,
        apiKey,
    };
}

/**
 * A hit's picture address: Google's, else the page's og:image, else null.
 * @param {SearchResult} r
 */
function pictureOf(r) {
    return r.image || r.pageImage || null;
}

/**
 * One hit in the wire shape.
 * @param {SearchResult} r @param {number} i @param {number} n
 */
function wireResult(r, i, n) {
    return {
        source_type: 'web',
        title: r.title || 'Untitled',
        url: r.url || '',
        score: typeof r.score === 'number' ? r.score : 1 - (i / Math.max(1, n)),
        markdown: r.markdown || r.excerpt || r.snippet || '',
        snippet: r.snippet || '',
        citations: r.url ? [{ url: r.url, title: r.title || '' }] : [],
        image: pictureOf(r),
        metadata: {
            cache_hit: false, fetched_at: new Date().toISOString(),
            published: r.published || r.date || null, site: r.siteName || r.host || null, kind: r.kind || null,
        },
    };
}

/**
 * @param {WireBody} body @param {{ recency?: string | null, apiKey: string }} opts @param {SearchWeb} searchWeb
 */
async function searchServiceWeb(body, opts, searchWeb) {
    const { results, serp } = await searchWeb(webRequestOf(body, opts));
    return {
        results: results.map((r, i) => wireResult(r, i, results.length)),
        answer: serp.answer, knowledge: serp.knowledge, related_questions: serp.questions,
    };
}

module.exports = { searchServiceWeb, _internals: { webRequestOf, wireResult, positiveInt } };
