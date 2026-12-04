// @typecheck strict
'use strict';

/**
 * How the CPU web search (./nodeSearchTools.js) orders what it found.
 *
 *   passageScorer(targets)         the semantic score passages are ranked with: the
 *                                  configured embeddings (cosine), the CPU cross-encoder
 *                                  (cpu), or none (disabled)
 *   applyRerank(targets, q, hits)  the hits reranked on title, snippet and passages
 *                                  (cosine, cpu or provider), or as they came
 *   fuseWithSearchOrder(hits)      that order fused with Google's own
 *   normalizeBaseUrl, cleanError   shared with the cleanup step
 */

const { getAdapter } = require('../core/providers');
// Shared Azure-aware embedding chain (provider → legacy Azure → CPU). Same
// dispatcher KB ingestion uses, so cosine rerank works on an Azure-only setup
// and never hard-fails (CPU fallback) when no embedding model is configured.
const { dispatchEmbedTexts } = require('../core/embed/dispatch');
const log = require('../telemetry/log');
const { fuseRanks } = require('../core/webSearch/passages');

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
    const [{ vectors: qv }, { vectors: dv }] = await Promise.all([
        dispatchEmbedTexts([query], { kind: 'query' }),
        dispatchEmbedTexts(texts, { kind: 'passage' }),
    ]);
    const queryVec = (qv || [])[0];
    const docVecs = dv || [];
    if (!queryVec || docVecs.length !== texts.length) return null;
    return docVecs.map((/** @type {ArrayLike<number>} */ v) => cosineSimilarity(queryVec, v));
}

/** @type {SemanticScore} */
async function crossEncoderScores(query, texts) {
    const { rerankCpu } = require('../core/rerank/cpuCrossEncoder');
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

module.exports = { passageScorer, applyRerank, fuseWithSearchOrder, normalizeBaseUrl, cleanError };
