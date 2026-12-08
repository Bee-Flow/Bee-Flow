// @typecheck strict
'use strict';

/**
 * How the CPU web search (./nodeSearchTools.js) orders what it found.
 *
 *   rankSearch(targets, q, hits, { budget })   each read page's passages picked and the hits
 *                                  reordered, from ONE semantic call for the whole search
 *                                  (the query embedded once, every page's candidate passages
 *                                  and every hit's title and snippet together)
 *   passageScorer(targets)         the semantic score passages are ranked with: the
 *                                  configured embeddings (cosine), the CPU cross-encoder
 *                                  (cpu), or none (disabled)
 *   applyRerank(targets, q, hits)  the hits reranked on their own (provider: the chat
 *                                  model scores them), or as they came
 *   fuseWithSearchOrder(hits)      that order fused with Google's own
 *   normalizeBaseUrl, cleanError   shared with the cleanup step
 *
 * A search waits on its scores, so they fail fast: no retry backoff, a short
 * time-out (WEB_SEARCH_EMBED_TIMEOUT_MS), and the CPU embedder or cross-encoder
 * only when nothing else (a KB ingestion) is using it. Without scores the
 * passages are picked by BM25 and the hits keep Google's order.
 */

const { getAdapter } = require('../core/providers');
// Shared Azure-aware embedding chain (provider → legacy Azure → CPU). Same
// dispatcher KB ingestion uses, so cosine rerank works on an Azure-only setup
// and never hard-fails (CPU fallback) when no embedding model is configured.
const { dispatchEmbedTexts } = require('../core/embed/dispatch');
const log = require('../telemetry/log');
const { envInt } = require('../utils/envNumber.mts');
const { fuseRanks, splitPassages, passageCandidates, rankFromScores, excerpt } = require('../core/webSearch/passages');

/** Candidate passages per page for the CPU cross-encoder, which scores pairs one by one. */
const CPU_CANDIDATES = 4;

/** WEB_SEARCH_EMBED_TIMEOUT_MS: one embedding request of a web search (default 2.5 s; it does not retry). */
function embedTimeoutMs() {
    return envInt('WEB_SEARCH_EMBED_TIMEOUT_MS', 2500, { min: 250 });
}

/**
 * @typedef {import('./nodeSearchTools').SearchResult} SearchResult
 * @typedef {import('../core/llm/webSearchInferenceResolver').InferenceEntry} InferenceEntry
 * @typedef {import('../core/webSearch/passages').SemanticScore} SemanticScore
 */

/** @param {string | null | undefined} url */
function normalizeBaseUrl(url) {
    return (url || '').replace(/\/+$/, '');
}

// ─── Math ─────────────────────────────────────────────────────────

/** @param {ArrayLike<number> | null | undefined} a @param {ArrayLike<number> | null | undefined} b */
function cosineSimilarity(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    if (na === 0 || nb === 0) return 0;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** @param {unknown} err */
function cleanError(err) {
    const msg = /** @type {Error} */ (err)?.message || String(err);
    // The Mistral SDK stringifies its inner cause as "[object Request]" when an
    // upstream fetch fails with a TypeError: say what it is.
    return /\[object Request\]/.test(msg) ? 'transient upstream fetch error (Mistral SDK retry surfaced as TypeError)' : msg;
}

// ─── Semantic scores (embeddings or the CPU cross-encoder) ───────

/**
 * Cosine similarity of each text to the query, through the shared embedding
 * chain. TWO calls, not one: an asymmetric embedding model (EmbeddingGemma, e5)
 * needs the query marked AS a query, or it is embedded as a stored passage and
 * the ranking degrades with no error anywhere.
 * @type {SemanticScore}
 */
async function embeddingScores(query, texts) {
    const policy = { retries: false, timeoutMs: embedTimeoutMs(), parallel: true, cpu: /** @type {const} */ ('idle') };
    const [{ vectors: qv }, { vectors: dv }] = await Promise.all([
        dispatchEmbedTexts([query], { kind: 'query', ...policy }),
        dispatchEmbedTexts(texts, { kind: 'passage', ...policy }),
    ]);
    const queryVec = (qv || [])[0];
    const docVecs = dv || [];
    if (!queryVec || docVecs.length !== texts.length) return null;
    return docVecs.map((/** @type {ArrayLike<number>} */ v) => cosineSimilarity(queryVec, v));
}

/** @type {SemanticScore} */
async function crossEncoderScores(query, texts) {
    const { rerankCpu, cpuRerankBusy } = require('../core/rerank/cpuCrossEncoder');
    if (cpuRerankBusy()) {
        log.info('[NodeSearch] CPU cross-encoder busy; ranking without it');
        return null;
    }
    const scored = await rerankCpu(query, texts);
    if (!Array.isArray(scored) || scored.length === 0) return null;
    const out = texts.map(() => 0);
    for (const s of scored) if (typeof s?.index === 'number') out[s.index] = s.relevance_score;
    return out;
}

/**
 * The semantic score passages are ranked with, by the admin's rerank method.
 * @param {{ rerank?: InferenceEntry }} targets
 * @returns {SemanticScore | null}
 */
function passageScorer(targets) {
    const method = targets.rerank?.method || 'cosine';
    if (method === 'disabled') return null;
    if (method === 'cpu') return crossEncoderScores;
    return embeddingScores;
}

// ─── Rerank of the hits ───────────────────────────────────────────

/** @param {SearchResult} r */
function rerankText(r) {
    return `${r.title}\n${r.snippet}\n${(r.excerpt || r.content || '').slice(0, 1500)}`;
}

/** @param {SearchResult[]} results @param {number[] | null} scores */
function sortedByScores(results, scores) {
    if (!scores || scores.length !== results.length) return results;
    return results.map((r, i) => ({ ...r, score: scores[i] })).sort((a, b) => (b.score || 0) - (a.score || 0));
}

/**
 * The configured chat model scores the hits (method `provider`).
 * @param {InferenceEntry} rerankTarget @param {string} query @param {SearchResult[]} results
 * @returns {Promise<SearchResult[]>}
 */
async function rerankProviderLLM(rerankTarget, query, results) {
    if (!rerankTarget.providerType || !rerankTarget.endpoint) return results;
    const adapter = getAdapter(rerankTarget.providerType, rerankTarget.endpoint);
    const baseUrl = normalizeBaseUrl(rerankTarget.endpoint);
    const numbered = results.map((r, i) => `[${i}] ${r.title}\n${(r.snippet || '').slice(0, 300)}\n${(r.excerpt || '').slice(0, 400)}`).join('\n\n');
    const messages = [
        { role: 'system', content: 'You score search results for relevance. Return ONLY a JSON array of objects: [{"i": <index>, "score": <0-1>}]. No prose.' },
        { role: 'user', content: `Query: ${query}\n\nResults:\n${numbered}\n\nReturn JSON only.` },
    ];
    try {
        // A keyless (local) provider gets no key, as before: the adapter decides what that means.
        const out = await adapter.chat(/** @type {string} */ (rerankTarget.apiKey), baseUrl, /** @type {string} */ (rerankTarget.modelId), messages, {
            temperature: 0,
            maxTokens: 800,
            // Deterministic scoring call: no reasoning budget.
            reasoningEffort: 'none',
            timeoutMs: 20000,
            retries: { strategy: 'none' },
        });
        const match = (out.content || '').trim().match(/\[[\s\S]*\]/);
        if (!match) return results;
        /** @type {Map<number, number>} */
        const map = new Map();
        for (const s of JSON.parse(match[0])) {
            if (typeof s?.i === 'number' && typeof s?.score === 'number') map.set(s.i, s.score);
        }
        return sortedByScores(results, results.map((_, i) => map.get(i) ?? 0));
    } catch (err) {
        log.warn(`[NodeSearch] provider rerank failed (${cleanError(err)}); returning original order`);
        return results;
    }
}

/**
 * @param {{ rerank?: InferenceEntry }} targets @param {string} query @param {SearchResult[]} results
 * @returns {Promise<SearchResult[]>}
 */
async function applyRerank(targets, query, results) {
    const method = targets.rerank?.method || 'cosine';
    if (method === 'disabled' || results.length <= 1) return results;
    if (method === 'provider' && targets.rerank?.providerId && targets.rerank?.modelId) {
        return rerankProviderLLM(targets.rerank, query, results);
    }
    if (method === 'local') log.warn('[NodeSearch] rerank.method=local is not supported by node-search; falling back to cosine');
    const score = method === 'cpu' ? crossEncoderScores : embeddingScores;
    try {
        return sortedByScores(results, await score(query, results.map(rerankText)));
    } catch (err) {
        log.warn(`[NodeSearch] ${method} rerank failed (${cleanError(err)}); returning original order`);
        return results;
    }
}

// ─── One semantic call for the whole search ──────────────────────

/**
 * Do the hits get their score in the search's one semantic call (cosine, cpu,
 * local), rather than from the chat model (provider) or not at all (disabled)?
 * @param {{ rerank?: InferenceEntry }} targets @param {SearchResult[]} results
 */
function rerankInWave(targets, results) {
    const method = targets.rerank?.method || 'cosine';
    if (method === 'disabled' || results.length <= 1) return false;
    return !(method === 'provider' && targets.rerank?.providerId && targets.rerank?.modelId);
}

/**
 * Several lists of texts scored against the query in ONE call of the scorer,
 * each list handed back its own scores; null for every list without scores.
 * @param {SemanticScore | null} scorer @param {string} query @param {string[][]} groups
 * @returns {Promise<(number[] | null)[]>}
 */
async function scoreInOneWave(scorer, query, groups) {
    const texts = groups.flat();
    if (!scorer || texts.length === 0) return groups.map(() => null);
    const scores = await scorer(query, texts).catch((err) => {
        log.warn(`[NodeSearch] semantic scores failed (${cleanError(err)}); ranking lexically`);
        return null;
    });
    if (!scores || scores.length !== texts.length) return groups.map(() => null);
    let at = 0;
    return groups.map((g) => {
        const part = scores.slice(at, at + g.length);
        at += g.length;
        return part;
    });
}

/**
 * A hit's score: its title and snippet, and where its page was read, the
 * passage of that page that matches the query best.
 * @param {number[] | null} hitScores @param {SearchResult[]} results @param {Map<SearchResult, number>} bestPassage
 */
function combinedHitScores(hitScores, results, bestPassage) {
    if (!hitScores) return null;
    return results.map((r, i) => {
        const best = bestPassage.get(r);
        return best === undefined ? hitScores[i] : (hitScores[i] + best) / 2;
    });
}

/**
 * Each read page's passages picked within `budget` characters, and the hits
 * in their new order (not yet fused with Google's): the semantic part of both
 * from one call.
 * @param {{ rerank?: InferenceEntry }} targets @param {string} query @param {SearchResult[]} results
 * @param {{ budget: number }} opts
 * @returns {Promise<SearchResult[]>}
 */
async function rankSearch(targets, query, results, { budget }) {
    const scorer = passageScorer(targets);
    const limit = targets.rerank?.method === 'cpu' ? CPU_CANDIDATES : undefined;
    const pages = results.filter((r) => r.content).map((r) => {
        const passages = splitPassages(r.content || '');
        const plan = passageCandidates(query, passages, { limit });
        return { r, passages, plan, texts: plan.candidates.map((i) => passages[i].text) };
    });
    const hitsInWave = rerankInWave(targets, results);
    const groups = [...pages.map((p) => p.texts), ...(hitsInWave ? [results.map((r) => `${r.title}\n${r.snippet}`)] : [])];
    const scored = await scoreInOneWave(scorer, query, groups);
    /** @type {Map<SearchResult, number>} */
    const bestPassage = new Map();
    pages.forEach((p, k) => {
        const semantic = scored[k];
        p.r.excerpt = excerpt(p.passages, rankFromScores(p.plan, semantic), budget);
        if (semantic && semantic.length) bestPassage.set(p.r, Math.max(...semantic));
    });
    if (!hitsInWave) return applyRerank(targets, query, results);
    return sortedByScores(results, combinedHitScores(scored[pages.length], results, bestPassage));
}

/**
 * The reranked order fused with Google's own: a reranker that misreads one
 * hit cannot bury Google's best match, and Google's ranking keeps its weight.
 * @param {SearchResult[]} reranked  best first; `position` is Google's rank
 */
function fuseWithSearchOrder(reranked) {
    if (!reranked.some((r) => typeof r.score === 'number')) return reranked;
    const byGoogle = [...reranked.keys()].sort((a, b) => reranked[a].position - reranked[b].position);
    const fused = fuseRanks([[...reranked.keys()], byGoogle]);
    return [...reranked.keys()].sort((a, b) => (fused.get(b) || 0) - (fused.get(a) || 0)).map((i) => reranked[i]);
}

module.exports = { rankSearch, passageScorer, applyRerank, fuseWithSearchOrder, normalizeBaseUrl, cleanError };
