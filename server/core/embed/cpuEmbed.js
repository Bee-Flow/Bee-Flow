// @typecheck
/**
 * In-process embeddings via Transformers.js.
 *
 * Runs Xenova/multilingual-e5-small (MIT, 470 MB, 384-dim, 100+ langs)
 * entirely in Node — no GPU, no Python, no managed-API call. Used as
 * the CPU embedding tier when no provider is configured.
 *
 * 384-dim output is intentional: small footprint, fast pgvector queries,
 * works alongside any vector store column already provisioned for
 * 384-dim providers (e.g. text-embedding-3-small downcast).
 *
 * Resource guards mirror cpuCrossEncoder.js / localPiiDetection.js.
 */

const os = require('os');
const path = require('path');
const log = require('../../telemetry/log');
const { fallback, bestEffort } = require('../../utils/bestEffort');
const { markUsed } = require('../llm/cpuPipelineUsage');
const { envInt } = require('../../utils/envNumber.mts');
const { loadTransformers } = require('../llm/transformersRuntime');

// Pinned permissive-licensed embedding model (MIT). Multilingual-e5
// requires the "query: " / "passage: " prefix for best quality —
// callers don't have to know that; we add it in `embedTexts`.
const CPU_EMBED_MODEL_ID = 'Xenova/multilingual-e5-small';
const CPU_EMBED_DIM = 384;

const CPU_EMBED_TIMEOUT_MS       = envInt('CPU_EMBED_TIMEOUT_MS', 8000, { min: 1 });
// Cold-start budget for model download + ONNX init. See cpuCrossEncoder.js
// for the same pattern — both pipelines share the same cache directory
// so the first call after a fresh boot pays one download per model.
const CPU_EMBED_LOAD_TIMEOUT_MS  = envInt('CPU_EMBED_LOAD_TIMEOUT_MS', 60000, { min: 1 });
const CPU_EMBED_BATCH_SIZE       = envInt('CPU_EMBED_BATCH_SIZE', 16, { min: 1 });
const CPU_EMBED_TEXT_CHARS       = envInt('CPU_EMBED_TEXT_CHARS', 2000, { min: 1 });
const CPU_EMBED_WASM_THREADS = Math.max(
    1,
    Number(process.env.CPU_EMBED_WASM_THREADS) ||
        Math.max(1, Math.floor((os.cpus()?.length || 2) / 2))
);

const CPU_EMBED_CACHE_DIR = process.env.HF_HOME
    || process.env.TRANSFORMERS_CACHE
    || path.join(__dirname, '..', '..', 'data', 'transformers-cache');

let _pipelinePromise = null;
let _loadFailed = false;

async function getPipeline(localOnly = false) {
    if (_loadFailed) return null;
    if (_pipelinePromise) return _pipelinePromise;

    _pipelinePromise = (async () => {
        try {
            const { pipeline, env } = await loadTransformers();
            env.cacheDir = CPU_EMBED_CACHE_DIR;
            env.allowRemoteModels = true;
            env.allowLocalModels = true;
            try {
                if (env.backends?.onnx?.wasm) {
                    env.backends.onnx.wasm.numThreads = CPU_EMBED_WASM_THREADS;
                }
            } catch (err) { fallback('core/embed/cpuEmbed:getPipeline', err); /* older versions: ignore */ }

            const extractor = await withTimeout(
                pipeline('feature-extraction', CPU_EMBED_MODEL_ID, { dtype: 'q8', local_files_only: localOnly }),
                CPU_EMBED_LOAD_TIMEOUT_MS,
                'cpu-embed-load',
            );
            log.info(`[CpuEmbed] Model ${CPU_EMBED_MODEL_ID} ready (cache=${CPU_EMBED_CACHE_DIR}, dim=${CPU_EMBED_DIM}, threads=${CPU_EMBED_WASM_THREADS})`);
            return extractor;
        } catch (err) {
            log.warn(`[CpuEmbed] Failed to load ${CPU_EMBED_MODEL_ID}: ${err.message}`);
            _loadFailed = true;
            return null;
        }
    })();
    return _pipelinePromise;
}

let _inferenceChain = Promise.resolve();
/** cpuEmbed calls under way, the model load included. */
let _active = 0;

/**
 * Is the embedder working for someone (a KB ingestion, another search, its
 * own load)? A caller that waits on the answer and can do without vectors
 * skips it then instead of queueing behind that work.
 */
function cpuEmbedBusy() {
    return _active > 0;
}

function runSerialized(fn) {
    const next = _inferenceChain.then(() => fn(), () => fn());
    _inferenceChain = next.catch((e) => fallback('core/embed/cpuEmbed:runSerialized', e));
    return next;
}

function withTimeout(promise, ms, label) {
    if (!ms || ms <= 0) return promise;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        promise.then(
            v => { clearTimeout(timer); resolve(v); },
            e => { clearTimeout(timer); reject(e); },
        );
    });
}

/**
 * Embed an array of texts. Returns an array of 384-dim float vectors,
 * one per input, in the same order. Empty array on failure so callers
 * can fall back gracefully.
 *
 * @param {string[]} texts
 * @param {{ kind?: 'query'|'passage', warmup?: boolean, localOnly?: boolean, deadline?: number }} [options] `kind`
 *   controls the multilingual-e5 prefix. Default 'passage' (storage); use
 *   'query' for the search-time embedding. `warmup`: a boot warmup, not a
 *   request, so it does not count as use of the model (core/llm/cpuPipelineUsage.js).
 * @returns {Promise<number[][]>}
 */
async function cpuEmbed(texts, options = {}) {
    if (!Array.isArray(texts) || texts.length === 0) return [];
    _active += 1;
    try {
        return await embedTexts(texts, options);
    } finally {
        _active -= 1;
    }
}

/**
 * @param {string[]} texts
 * @param {{ kind?: 'query'|'passage', warmup?: boolean, localOnly?: boolean, deadline?: number }} options
 * @returns {Promise<number[][]>}
 */
async function embedTexts(texts, options) {
    const expired = () => options.deadline != null && Date.now() >= options.deadline;
    if (expired()) return [];
    const extractor = await getPipeline(options.localOnly);
    if (!extractor) return [];

    const prefix = options.kind === 'query' ? 'query: ' : 'passage: ';
    const prepared = texts.map(t => prefix + String(t || '').slice(0, CPU_EMBED_TEXT_CHARS));

    const out = [];
    for (let i = 0; i < prepared.length; i += CPU_EMBED_BATCH_SIZE) {
        const batch = prepared.slice(i, i + CPU_EMBED_BATCH_SIZE);
        try {
            const startedAt = Date.now();
            // A search may have returned lexical results while waiting for
            // model loading or an ingestion batch. Drop stale work in queue.
            const tensors = await runSerialized(() =>
                expired() ? null : withTimeout(
                    extractor(batch, { pooling: 'mean', normalize: true }),
                    CPU_EMBED_TIMEOUT_MS,
                    'cpu-embed'
                )
            );
            if (!tensors) return [];
            // tensors is a Tensor whose `.tolist()` yields [batch][dim]
            const list = typeof tensors.tolist === 'function' ? tensors.tolist() : tensors;
            for (const vec of list) out.push(Array.from(vec));
            log.info(`[CpuEmbed] embedded ${batch.length} texts in ${Date.now() - startedAt}ms`);
        } catch (err) {
            log.warn(`[CpuEmbed] inference failed (${err.message})`);
            return [];
        }
    }
    if (!options.warmup) markUsed('embed');
    return out;
}

/**
 * Never throws. The session build blocks the main thread for seconds on a
 * small host, so boot/cpuPipelineWarmup.js decides when, and whether, to call it.
 */
async function warmup() {
    try {
        const out = await cpuEmbed(['warmup'], { warmup: true });
        if (out.length > 0) {
            log.info('[CpuEmbed] Warmup complete — first user query will be fast.');
        }
    } catch (err) { bestEffort('core/embed/cpuEmbed:warmup', err); /* fail-open */ }
}

module.exports = {
    cpuEmbed,
    cpuEmbedBusy,
    warmup,
    CPU_EMBED_MODEL_ID,
    CPU_EMBED_DIM,
};
