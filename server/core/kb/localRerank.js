// @typecheck
/**
 * Phase 2 of a local KB search: the reranker chain (llama.cpp > provider rerank > Azure Cohere >
 * CPU cross-encoder > GPU sidecar > RRF passthrough), and `applyRerank`, the
 * one function every branch reorders through.
 */

const { cpuScoreKind } = require('./retrievalPolicy');
const { recordSidecarCall } = require('../../telemetry/metrics');
const { getServiceHeaders } = require('../serviceAuth');
const endpoints = require('../http/configuredEndpointFetch');
const log = require('../../telemetry/log');

// Collaborators that sit in the server's large import cycle are handed in by
// the barrel (localKBIngest.js) through wire(), so this module imports none of
// them itself and the cycle does not grow (lint:scc-ratchet). Lazy ones stay
// lazy: the barrel passes a loader, called at the point of use.
let configStore = null;
let loadLlamaCppRerank = null;
/** @type {() => typeof import('../rerank/providerRerank')} */
let loadProviderRerank = () => require('../rerank/providerRerank');
function wire(deps) {
    ({ configStore, loadLlamaCppRerank } = deps);
    if (deps.loadProviderRerank) loadProviderRerank = deps.loadProviderRerank;
}

/**
 * Re-order the candidate rows by a reranker's verdict, KEEPING each row whole.
 *
 * ── WHY THIS IS A FUNCTION AND NOT FOUR MAP CALLS ───────────────────
 * All four reranker branches (Azure Cohere, the CPU cross-encoder, the GPU
 * sidecar, and the GPU retry inside the CPU branch) would otherwise rebuild the row
 * from four fields: `{ content, title, source_uri, score }`. Everything else
 * would be dropped — `id`, `document_id`, `chunk_id`, and anything a later column
 * adds.
 *
 * That is what made a citation unable to say more than the document's TITLE.
 * "Personeelshandboek" is not a citation; "Personeelshandboek, p. 12" is, and
 * the id needed to fetch that passage back had been thrown away one line after
 * the database returned it. A reranker's only job is to say WHICH rows and in
 * what ORDER — it has no business editing them.
 *
 * @param {Array} rows      the candidates, in the order the reranker saw them
 * @param {Array<{ index?: number, relevance_score: number } | null> | null | undefined} ranked    `[{ index, relevance_score }]` from the reranker
 * @returns {Array} the same row objects, reordered, carrying the new score
 */
function applyRerank(rows, ranked, kind = null) {
    const out = [];
    const seen = new Set();
    for (const r of ranked || []) {
        if (!r || !Number.isInteger(r.index) || seen.has(r.index) || !Number.isFinite(r.relevance_score)) continue;
        seen.add(r.index);
        const row = rows[r?.index];
        // An index the reranker invented, or one for a row we no longer have,
        // is skipped rather than becoming an `undefined` in the results.
        if (!row) continue;
        const source = kind === 'cpu' ? cpuScoreKind(out.length, r.index, r.relevance_score) : kind;
        out.push({ ...row, score: r.relevance_score, ...(source ? { score_kind: source } : {}) });
    }
    return kind && !out.length ? rows : out;
}

/**
 * The admin's reranker settings, read once per search: the Azure Cohere
 * endpoint (config or env), the GPU sidecar URL and the CPU opt-out. Also what
 * the boot warmup reads, through the same function, so the two cannot drift.
 *
 * @param {{ getConfig: (key: string) => Promise<any>, getSecret: (key: string) => Promise<any> }} store
 * @returns {Promise<{ providerId: string | undefined, providerModel: string | undefined, azureEndpoint: string | undefined, azureKey: string | undefined, azureModel: string, localUrl: string | undefined, cpuEnabled: boolean }>}
 */
async function readRerankTierInputs(store) {
    return {
        // Provider rerank tier: an LLM provider record + a rerank model (IONOS, vLLM, ...).
        providerId: await store.getConfig('rerank_provider_id') || undefined,
        providerModel: await store.getConfig('rerank_model') || undefined,
        azureEndpoint: await store.getConfig('azure_reranker_endpoint') || process.env.AZURE_RERANKER_ENDPOINT,
        azureKey: await store.getSecret('azure_reranker_key') || process.env.AZURE_RERANKER_KEY,
        azureModel: await store.getConfig('azure_reranker_model') || process.env.AZURE_RERANKER_MODEL || 'Cohere-rerank-v4.0-fast',
        localUrl: process.env.RERANKER_URL,
        // Admin opt-in for the CPU cross-encoder. Default true so fresh installs
        // get reranking out of the box; admins who want only Azure or only GPU
        // can disable it via `cpu_reranker_enabled = false`.
        cpuEnabled: (await store.getConfig('cpu_reranker_enabled')) !== false,
    };
}

/**
 * Would a KB search reach the CPU cross-encoder with these settings? Mirrors
 * the chain in rerankCandidates (llama.cpp > Azure Cohere > CPU): a tier
 * ahead of it that is configured takes the search, whether or not it answers.
 * For the boot warmup: a model no search can reach is not worth loading.
 *
 * @param {{ llamaCppEnabled: boolean, providerId?: string, providerModel?: string, azureEndpoint?: string, azureKey?: string, cpuEnabled: boolean }} inputs
 */
function cpuTierConfigured({ llamaCppEnabled, providerId, providerModel, azureEndpoint, azureKey, cpuEnabled }) {
    return !llamaCppEnabled && !(providerId && providerModel) && !(azureEndpoint && azureKey) && cpuEnabled;
}

/**
 * Rerank the fused candidates of a search. Holds no DB connection: the
 * caller released its own before calling.
 *
 * @param {Array} candidates  the RRF-ordered rows
 * @param {string} query
 * @param {number} topK
 * @returns {Promise<Array>} the rows in the reranker's order, or the
 *   candidates unchanged when no reranker answered
 */
async function rerankCandidates(candidates, query, topK) {
    if (!candidates.length) return candidates;
    const signal = AbortSignal.timeout(1800);
    const expired = new Promise(resolve => signal.addEventListener('abort', () => resolve(candidates), { once: true }));
    try {
        return await Promise.race([rankWithinBudget(candidates, query, topK, signal), expired]);
    } catch (error) {
        log.warn('[LocalKBSearch] Reranking failed; keeping fusion order', error.message);
        return candidates;
    }
}

/** @param {unknown} data */
function readRerankResponse(data) {
    if (!data || typeof data !== 'object' || !('results' in data) || !Array.isArray(data.results)) {
        return { results: [], latency_ms: null };
    }
    return {
        results: data.results,
        latency_ms: 'latency_ms' in data && typeof data.latency_ms === 'number' ? data.latency_ms : null,
    };
}

async function rankWithinBudget(candidates, query, topK, signal) {
    let results = candidates;
    // ── Phase 2: Reranking — no DB connection held during these API calls ──
    // Priority: llama.cpp (opt-in) > provider rerank (`rerank_provider_id` +
    // `rerank_model`) > Azure Cohere > CPU cross-encoder (in-process) >
    // local GPU vLLM sidecar (`RERANKER_URL`) > RRF passthrough.
    // CPU branch sits ahead of the GPU sidecar so users without a GPU box
    // get a working reranker by default; existing GPU users are unaffected.
    const {
        providerId: rerankProviderId,
        providerModel: rerankProviderModel,
        azureEndpoint: azureRerankerEndpoint,
        azureKey: azureRerankerKey,
        azureModel: azureRerankerModel,
        localUrl: localRerankerUrl,
        cpuEnabled: cpuRerankerEnabled,
    } = await readRerankTierInputs(configStore);
    // Opt-in (config `llamacpp_rerank_enabled`), so no existing install changes
    // behaviour. When an admin has turned it on they have a local GPU
    // cross-encoder that is both better and cheaper than the alternatives, so it
    // goes first — and it keeps the query on the box, which the cloud tier does
    // not. Returns [] on any failure, which falls through to the tiers below.
    // isAvailable: turned on and not backing off after the router was unreachable.
    const { rerankLlamaCpp, isAvailable: llamaCppRerankAvailable } = loadLlamaCppRerank();
    const useLlamaCppRerank = results.length > 0 && await llamaCppRerankAvailable();
    let llamaCppReranked = false;
    if (signal.aborted) return candidates;
    if (useLlamaCppRerank) {
        const t0 = Date.now();
        const scored = await rerankLlamaCpp(query, results.map(r => r.content), topK, signal);
        if (scored.length > 0) {
            results = applyRerank(results, scored, 'llama');
            llamaCppReranked = true;
            log.info(`[LocalKBSearch] llama.cpp reranked ${scored.length} results in ${Date.now() - t0}ms (top=${results[0]?.score?.toFixed(3)})`);
        } else {
            log.warn('[LocalKBSearch] llama.cpp rerank returned nothing; falling through');
        }
    }

    // ── Provider rerank: a configured LLM provider's /v1/rerank (IONOS, vLLM, ...) ──
    // Scores are 0..1. Any error falls through to the next tier.
    if (signal.aborted) return candidates;
    let providerReranked = false;
    if (!llamaCppReranked && rerankProviderId && rerankProviderModel && results.length > 0) {
        const t0 = Date.now();
        try {
            const { providerRerank } = loadProviderRerank();
            const scored = await providerRerank({
                providerId: rerankProviderId,
                model: rerankProviderModel,
                query,
                documents: results.map(r => r.content),
                topN: topK, signal,
            });
            if (scored.length > 0) {
                results = applyRerank(results, scored.map(s => ({ index: s.index, relevance_score: s.score })), /cohere/i.test(rerankProviderModel) ? 'cohere' : 'provider');
                providerReranked = true;
                log.info(`[LocalKBSearch] Provider rerank (${rerankProviderModel}) reranked ${scored.length} results in ${Date.now() - t0}ms (top=${results[0]?.score?.toFixed(3)})`);
            } else {
                log.warn('[LocalKBSearch] Provider rerank returned nothing; falling through');
            }
        } catch (providerErr) {
            log.warn(`[LocalKBSearch] Provider rerank failed (${/** @type {Error} */ (providerErr).message}); falling through`);
        }
    }

    if (signal.aborted) return candidates;
    if (llamaCppReranked || providerReranked) {
        // already ranked above
    } else if (azureRerankerEndpoint && azureRerankerKey && results.length > 0) {
        // ── Azure Cohere rerank (primary — no GPU required) ──
        try {
            const rrEndpoint = azureRerankerEndpoint.replace(/\/+$/, '');
            const requestBody = JSON.stringify({
                model: azureRerankerModel,
                query,
                documents: results.map(r => r.content),
                top_n: topK,
            });
            const headers = {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${azureRerankerKey}`,
            };

            // Try paths in order of likelihood — cache the working one
            const RERANK_PATHS = ['/providers/cohere/v2/rerank', '/v1/rerank', '/v2/rerank'];
            if (!global._azureRerankerPath) global._azureRerankerPath = null;

            const pathsToTry = global._azureRerankerPath
                ? [global._azureRerankerPath]
                : RERANK_PATHS;

            let rerankerData = null;
            for (const path of pathsToTry) {
                const url = `${rrEndpoint}${path}`;
                log.info(`[LocalKBSearch] Trying Azure reranker: ${url} (model=${azureRerankerModel}, docs=${results.length})`);
                const res = await endpoints.fetchConfiguredEndpoint(url, {
                    method: 'POST',
                    headers,
                    body: requestBody,
                    signal,
                });
                if (res.ok) {
                    rerankerData = readRerankResponse(await res.json());
                    global._azureRerankerPath = path;  // cache for future calls
                    break;
                }
                const errBody = await res.text().catch(() => '');
                log.warn(`[LocalKBSearch] Azure reranker ${path} → ${res.status}: ${errBody.slice(0, 200)}`);
                if (res.status === 401 || res.status === 403) break; // auth issue, no point trying other paths
            }

            if (rerankerData?.results?.length > 0) {
                results = applyRerank(results, rerankerData.results, 'cohere');
                log.info(`[LocalKBSearch] Azure Cohere reranked ${rerankerData.results.length} results (top=${results[0]?.score})`);
            } else if (!rerankerData) {
                log.warn(`[LocalKBSearch] All Azure reranker paths failed, falling back to RRF`);
            }
        } catch (rerankerErr) {
            log.warn(`[LocalKBSearch] Azure reranker error (${/** @type {Error} */ (rerankerErr).message}), falling back to RRF`);
        }
    } else if (cpuRerankerEnabled && results.length > 0) {
        // ── CPU cross-encoder (Transformers.js, MIT bge-reranker-base) ──
        // Runs in-process; first call lazy-loads the model (~280 MB).
        // Returns early if the pipeline is unavailable so we still try
        // the GPU sidecar (next branch) before falling back to RRF.
        try {
            const { rerankCpu, cpuRerankBusy } = require('../rerank/cpuCrossEncoder');
            if (cpuRerankBusy()) return candidates;
            const scored = await rerankCpu(query, results.map(r => r.content), topK);
            if (scored.length > 0) {
                results = applyRerank(results, scored, 'cpu');
            } else if (localRerankerUrl) {
                // Fall through to GPU sidecar
                throw new Error('CPU reranker unavailable, trying GPU sidecar');
            }
        } catch (cpuErr) {
            if (localRerankerUrl) {
                log.warn(`[LocalKBSearch] CPU rerank failed (${/** @type {Error} */ (cpuErr).message}); trying GPU sidecar`);
                // Fall through by re-running the GPU branch below
                try {
                    const rerankerRes = await endpoints.fetchConfiguredEndpoint(`${localRerankerUrl}/rerank`, {
                        method: 'POST',
                        headers: getServiceHeaders(),
                        body: JSON.stringify({ query, documents: results.map(r => r.content), top_n: topK }),
                        signal,
                    });
                    if (rerankerRes.ok) {
                        const rerankerData = readRerankResponse(await rerankerRes.json());
                        if (rerankerData.results.length > 0) {
                            results = applyRerank(results, rerankerData.results, 'sidecar');
                        }
                    }
                } catch (gpuErr) {
                    log.warn(`[LocalKBSearch] GPU sidecar also failed (${/** @type {Error} */ (gpuErr).message}); using RRF`);
                }
            } else {
                log.warn(`[LocalKBSearch] CPU rerank failed (${/** @type {Error} */ (cpuErr).message}); using RRF`);
            }
        }
    } else if (localRerankerUrl && results.length > 0) {
        // ── Local GPU cross-encoder sidecar (only when Azure is NOT configured) ──
        const rerankT0 = Date.now();
        try {
            const rerankerRes = await endpoints.fetchConfiguredEndpoint(`${localRerankerUrl}/rerank`, {
                method: 'POST',
                headers: getServiceHeaders(),
                body: JSON.stringify({
                    query,
                    documents: results.map(r => r.content),
                    top_n: topK,
                }),
                signal,
            });

            if (rerankerRes.ok) {
                recordSidecarCall({ service: 'rerank', status: 'ok', durationMs: Date.now() - rerankT0 });
                const rerankerData = readRerankResponse(await rerankerRes.json());
                if (rerankerData.results.length > 0) {
                    results = applyRerank(results, rerankerData.results, 'sidecar');
                    log.info(`[LocalKBSearch] Local GPU reranked ${rerankerData.results.length} results in ${rerankerData.latency_ms || '?'}ms (top=${results[0]?.score})`);
                }
            } else {
                recordSidecarCall({ service: 'rerank', status: 'error', durationMs: Date.now() - rerankT0 });
                log.warn(`[LocalKBSearch] Local GPU reranker responded ${rerankerRes.status}, falling back to RRF`);
            }
        } catch (rerankerErr) {
            recordSidecarCall({ service: 'rerank', status: 'error', durationMs: Date.now() - rerankT0 });
            log.warn(`[LocalKBSearch] Local GPU reranker unavailable (${/** @type {Error} */ (rerankerErr).message}), falling back to RRF`);
        }
    } else {
        log.info('[LocalKBSearch] No reranker configured — using RRF scores');
    }

    return results;
}

module.exports = { applyRerank, rerankCandidates, wire, readRerankTierInputs, cpuTierConfigured };

/** @typedef {typeof globalThis & { _azureRerankerPath?: string | null }} AzureRerankerGlobal */
