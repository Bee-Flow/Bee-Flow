// @typecheck
/**
 * Local KB search: hybrid (vector + full-text) retrieval over `kb_chunks`,
 * reciprocal rank fusion, the context window, then the reranker
 * (localRerank.js), the document facts (kbDocumentFacts.js) and the relation
 * hop. The query and fusion steps live in ./localSearchSteps.
 */

const { getClient } = require('../../db');
const log = require('../../telemetry/log');
const { ensureKBChunksTable, isPgvectorAvailable } = require('./kbChunksSchema');
const { rerankCandidates } = require('./localRerank');
const { enrichWithDocumentFacts } = require('./kbDocumentFacts');
const { supportingSources, selectSources, completeShortSources } = require('./sourceCoverage');
const {
    lexicalSearch, MIN_VEC_SCORE, ftsQueriesFor, queryCandidates, makeOrphanFilter, fuseCandidates, expandContextWindow,
} = require('./localSearchSteps');

// Collaborators that sit in the server's large import cycle are handed in by
// the barrel (localKBIngest.js) through wire(), so this module imports none of
// them itself and the cycle does not grow (lint:scc-ratchet). Lazy ones stay
// lazy: the barrel passes a loader, called at the point of use.
const { createHash } = require('node:crypto');
const { contextualVector, uniquePassages, retrievalPlan } = require('./retrievalPolicy');
let dispatchEmbedTexts = null;
let embeddingSpace = null;
const pending = new Map();
function wire(deps) {
    ({ dispatchEmbedTexts, embeddingSpace } = deps);
}

// ── Query embedding LRU cache ───────────────────────────────────────
// Avoids repeated Azure API calls (~200-400ms each) for identical queries.
const EMBEDDING_CACHE_MAX = 500;
const EMBEDDING_CACHE_TTL = 30 * 60 * 1000; // 30 minutes — query embeddings are stable
const _embeddingCache = new Map();

/**
 * @param {string} query
 */
function getCachedEmbedding(query) {
    const entry = _embeddingCache.get(query);
    if (!entry) return null;
    if (Date.now() - entry.ts > EMBEDDING_CACHE_TTL) {
        _embeddingCache.delete(query);
        return null;
    }
    _embeddingCache.delete(query);
    _embeddingCache.set(query, entry);
    return entry.embedding;
}

/**
 * @param {string} embedding
 * @param {string} query
 */
function setCachedEmbedding(query, embedding) {
    // Evict oldest if at capacity
    if (_embeddingCache.size >= EMBEDDING_CACHE_MAX) {
        const oldestKey = _embeddingCache.keys().next().value;
        _embeddingCache.delete(oldestKey);
    }
    _embeddingCache.set(query, { embedding, ts: Date.now() });
}

// Interleave to give both sides of a comparison room before one rerank.
function mergeSearches(searches) {
    const combined = [];
    const limit = Math.max(...searches.map(s => s.rows.length));
    for (let i = 0; i < limit; i++) {
        for (const search of searches) if (search.rows[i]) combined.push(search.rows[i]);
    }
    return uniquePassages(combined).slice(0, 50);
}

/**
 * Search locally-ingested KB chunks using hybrid (vector + FTS) search.
 *
 * @param {string} tenantId — user ID
 * @param {string[]} kbIds — knowledge base IDs to search
 * @param {string} query — user query text
 * @param {{ topK?: number, conversationId?: unknown }} options `topK`: defaults to 10
 * @returns {Promise<Array<{content: string, title: string, source_uri: string, score: number}>>}
 */
async function searchLocally(tenantId, kbIds, query, options = {}) {
    const { topK = 10 } = options;
    const _searchStart = Date.now();
    log.info(`[LocalKBSearch] searchLocally — tenantId="${tenantId}" kbIds=${JSON.stringify(kbIds)} query ${query.length} chars`);

    // Bootstrap pgvector. Don't pin a dim — `dispatchEmbedTexts` will tell us
    // what the configured provider actually produces (1024 for mistral-embed,
    // 1536 for text-embedding-3-small, 384 for the CPU fallback) and the table
    // reconciles to it on first ingest.
    await ensureKBChunksTable();

    const plan = retrievalPlan(query, topK);
    const thread = tenantId && typeof options.conversationId === 'string' && options.conversationId && plan.variants.length === 1
        ? JSON.stringify([tenantId, options.conversationId, [...kbIds].sort(), plan.filters]) : null;
    const vectors = cachedQueries(tenantId, plan.variants, thread);
    const searches = await Promise.all(plan.variants.map((part, i) =>
        retrieve(kbIds, part, plan.depth, plan.filters, vectors.then(batch => batch[i]))));
    const vectorStr = searches[0].vectorStr;
    const candidates = mergeSearches(searches);
    const rerankStart = Date.now();
    const ranked = await rerankCandidates(candidates, plan.query, Math.min(topK + 3, candidates.length));
    const rerankMs = Date.now() - rerankStart;
    const links = new Map(searches.flatMap(search => [...search.links]));
    /** @type {any[] & { _orphanFiltered?: boolean, _metrics?: object }} */
    const results = selectSources(ranked, candidates, links, plan.query, topK);
    const short = results.filter(row => row.kb_id && row.document_id && (row.chunk_id === 0 || row.chunk_id === 1) &&
        !results.some(other => other.kb_id === row.kb_id && other.document_id === row.document_id && other.chunk_id === 1 - row.chunk_id));
    if (short.length) {
        try {
            const client = await getClient();
            try { await completeShortSources(client, short); }
            finally { client.release(); }
        } catch (error) {
            log.warn('[LocalKBSearch] Continuation lookup failed', error.message);
        }
    }

    await enrichWithDocumentFacts(results);

    // A table row knows which rows it points at, and which point at it. One
    // exact hop along those ids — after the reranker, on the survivors only,
    // under its own time budget — folds the linked rows into the passage.
    // Never fails the search: a hop that cannot run leaves the passage as it
    // was, which is what every search returned before it existed.
    try {
        const { expandRelations } = require('./relationHop');
        if (!Object.keys(plan.filters).length) await expandRelations(results, { kbIds, query, vectorStr });
    } catch (hopErr) {
        log.warn(`[LocalKBSearch] Relation hop failed: ${/** @type {Error} */ (hopErr).message}`);
    }

    // Mark results as orphan-filtered so callers don't duplicate the work
    results._orphanFiltered = true;

    // Attach search metrics for observability
    const totalMs = Date.now() - _searchStart;
    results._metrics = {
        latencyMs: totalMs,
        vecCandidates: searches.reduce((n, s) => n + s.vectorCount, 0),
        ftsCandidates: searches.reduce((n, s) => n + s.lexicalCount, 0),
        ftsMode: searches.map(s => s.mode).join('+'),
        strategy: plan.mode,
        scoreKind: ranked[0]?.score_kind || 'none',
        rerankMs,
        retrievalMs: rerankStart - _searchStart,
        topScore: results[0]?.score || 0,
        resultCount: results.length,
    };

    log.info('[LocalKBSearch] completed', results._metrics);
    return results;
}

async function retrieve(kbIds, query, topK, filters, vector) {
    const fts = ftsQueriesFor(query);
    const lexical = (async () => {
        const client = await getClient();
        try { return await lexicalSearch(client, kbIds, fts, filters); }
        finally { client.release(); }
    })().catch(error => {
        log.warn('[LocalKBSearch] Lexical connection failed', error.message);
        return { rows: [], mode: 'error' };
    });
    // The FTS lease is requested first and always released independently.
    // Even a single-connection pool can finish this without a nested checkout.
    const vectorStr = await vector;
    const client = await getClient();
    try {
        const { vectorResults, ftsResults, validDocIds } = await queryCandidates(client, {
            kbIds, topK, vectorStr, pgvector: isPgvectorAvailable(), fts, lexical, filters,
        });
        const keep = makeOrphanFilter(validDocIds);
        const vectors = keep(vectorResults.rows.filter(r => r.vec_score >= MIN_VEC_SCORE));
        const hits = keep(ftsResults.rows);
        const rows = fuseCandidates(vectors, hits, { query, topK });
        const links = supportingSources(rows, hits, vectors);
        await expandContextWindow(client, rows, keep);
        return { rows, links, vectorStr, vectorCount: vectors.length, lexicalCount: ftsResults.rows.length, mode: ftsResults.mode };
    } finally { client.release(); }
}

// Batch comparison branches together so they share a single CPU queue slot.
async function cachedQueries(tenantId, queries, thread) {
    const empty = queries.map(() => null);
    if (!isPgvectorAvailable()) return empty;
    try {
        const space = await embeddingSpace();
        const keys = queries.map(query => createHash('sha256').update(JSON.stringify([tenantId, space, query])).digest('hex'));
        const hits = keys.map(key => getCachedEmbedding(key) || pending.get(key));
        const misses = queries.map((query, i) => ({ query, key: keys[i], i })).filter(item => !hits[item.i]);
        if (misses.length) {
            const batch = embedQueries(misses.map(item => item.query));
            for (const [j, item] of misses.entries()) {
                const request = batch.then(vectors => {
                    const vector = vectors[j] || null;
                    if (vector) setCachedEmbedding(item.key, vector);
                    return vector;
                }).finally(() => pending.delete(item.key));
                pending.set(item.key, request);
                hits[item.i] = request;
            }
        }
        const vectors = await Promise.all(hits);
        if (!thread || !vectors[0]) return vectors;
        const scope = createHash('sha256').update(JSON.stringify([thread, space])).digest('hex');
        const rewritten = contextualVector(queries[0], vectors[0], getCachedEmbedding(scope));
        if (rewritten === vectors[0]) setCachedEmbedding(scope, vectors[0]);
        return [rewritten];
    } catch (error) {
        log.warn('[LocalKBSearch] Embedding unavailable', error.message);
        return empty;
    }
}

async function embedQueries(queries) {
    let timer;
    const budget = 1200;
    try {
        const result = await Promise.race([
            dispatchEmbedTexts(queries, { kind: 'query', retries: false, timeoutMs: 900, cpuDeadline: Date.now() + budget }),
            new Promise(resolve => { timer = setTimeout(() => resolve(null), budget); }),
        ]);
        if (result?.vectors?.length !== queries.length || result.providerError) return [];
        return result.vectors.map(v => v?.length ? '[' + v.join(',') + ']' : null);
    } finally { clearTimeout(timer); }
}

module.exports = { searchLocally, wire };
