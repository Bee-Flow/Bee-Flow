// @typecheck
/**
 * Local transcription: NPU first, in-process CPU as the fallback.
 *
 * `transcribeLocally` prefers Whisper large-v3-turbo on the XDNA2 NPU when the
 * FastFlowLM service is reachable (see npuWhisper.js) and only then falls back
 * to the in-process Transformers.js model below. Both return the same shape, so
 * every caller of the `local` provider gets the better model with no change of
 * its own. The CPU path stays because it is the only one that works on a box
 * with no NPU — which is every deployment except this one, today.
 *
 * ── The in-process CPU model (fallback) ──
 * Transformers.js (Whisper-base).
 *
 * Pattern mirrored on `server/core/localPiiDetection.js`:
 *  - Lazy load of the pipeline on the first call (fast server boot).
 *  - Single-flight queue so that two simultaneous uploads do not double
 *    the memory together.
 *  - Hard wallclock timeout and a max audio-duration cap so that a large
 *    upload cannot pin the host.
 *  - Fail-open: if the model cannot load or the inference fails, we return
 *    null and the caller gives the user a neat error message
 *    (instead of a crash).
 *
 * Output matches `transcribeWithWhisperX()` in `server/routes/transcriptions.js`:
 *   { text, segments: [{ text, start, end, speakerId }] }
 *
 * Speaker diarization is **out of scope** for local — all segments
 * get `speaker_0`. For multi-speaker meetings the cloud route
 * (Voxtral / WhisperX / Azure) remains the right choice.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const log = require('../../telemetry/log');
const { buildAudioArgs, runFfmpeg } = require('../media/ffmpeg');
const { fallback, bestEffort, ignoreGone } = require('../../utils/bestEffort');
const { markUsed } = require('../llm/cpuPipelineUsage');
const { envInt, envNumber } = require('../../utils/envNumber.mts');
const { loadTransformers } = require('../llm/transformersRuntime.mts');

const LOCAL_WHISPER_MODEL_ID = process.env.LOCAL_WHISPER_MODEL || 'Xenova/whisper-base';
const LOCAL_WHISPER_DTYPE    = process.env.LOCAL_WHISPER_DTYPE   || 'q4';

// The same cache as core/embed/cpuEmbed.js and core/rerank/cpuCrossEncoder.js.
// Transformers.js keeps ONE `env` per process, and its default cacheDir sits
// inside node_modules: whichever pipeline loaded first used to decide where
// Whisper's weights went. The image keeps node_modules read-only for the
// `node` user, so that default is not writable there.
const LOCAL_WHISPER_CACHE_DIR = process.env.HF_HOME
    || process.env.TRANSFORMERS_CACHE
    || path.join(__dirname, '..', '..', 'data', 'transformers-cache');

const LOCAL_WHISPER_MAX_DURATION_SEC = envNumber('LOCAL_WHISPER_MAX_DURATION_SEC', 600, { positive: true }); // 10 min
const LOCAL_WHISPER_TIMEOUT_MS       = envInt('LOCAL_WHISPER_TIMEOUT_MS', 600_000, { min: 1 });
const LOCAL_WHISPER_WASM_THREADS     = Math.max(
    1,
    Number(process.env.LOCAL_WHISPER_WASM_THREADS) ||
        Math.max(1, Math.floor((os.cpus()?.length || 2) / 2))
);

// Whisper-language hint mapping (BCP-47 → whisper langtag).
/** @type {Record<string, string>} */
const LANGUAGE_HINTS = {
    nl: 'dutch', en: 'english', de: 'german', fr: 'french',
    es: 'spanish', it: 'italian', pt: 'portuguese', pl: 'polish',
    tr: 'turkish', ja: 'japanese', zh: 'chinese', ko: 'korean',
    ar: 'arabic', ru: 'russian',
};

/**
 * @type {Promise<import("@huggingface/transformers", { with: { "resolution-mode": "import" } }).AutomaticSpeechRecognitionPipeline | null> | null}
 */
let _pipelinePromise = null;
let _loadFailed = false;

async function getPipeline() {
    if (_loadFailed) return null;
    if (_pipelinePromise) return _pipelinePromise;

    _pipelinePromise = (async () => {
        try {
            const { pipeline, env } = await loadTransformers();
            env.cacheDir = LOCAL_WHISPER_CACHE_DIR;
            env.allowRemoteModels = true;
            try {
                if (env.backends?.onnx?.wasm) {
                    env.backends.onnx.wasm.numThreads = LOCAL_WHISPER_WASM_THREADS;
                }
            } catch (err) { fallback('core/voice/localWhisper:getPipeline', err); /* older versions: ignore */ }

            const transcriber = await pipeline(
                'automatic-speech-recognition',
                LOCAL_WHISPER_MODEL_ID,
                { dtype: /** @type {import('@huggingface/transformers').DataType} */ (LOCAL_WHISPER_DTYPE) }, // env-configured string
            );
            log.info(`[LocalWhisper] Model ${LOCAL_WHISPER_MODEL_ID} ready (threads=${LOCAL_WHISPER_WASM_THREADS}, maxDuration=${LOCAL_WHISPER_MAX_DURATION_SEC}s)`);
            return transcriber;
        } catch (err) {
            log.warn(`[LocalWhisper] Failed to load ${LOCAL_WHISPER_MODEL_ID}: ${/** @type {Error} */ (err).message}`);
            _loadFailed = true;
            return null;
        }
    })();
    return _pipelinePromise;
}

// ── Single-flight queue ──────────────────────────────────────────────
let _inferenceChain = Promise.resolve();
/**
 * @param {() => void} fn
 */
function runSerialized(fn) {
    const next = _inferenceChain.then(() => fn(), () => fn());
    _inferenceChain = next.catch((e) => fallback('core/voice/localWhisper:runSerialized', e));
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

// ── ffmpeg → 16 kHz mono Float32Array ────────────────────────────────
//
// Transformers.js Whisper expects a Float32Array of audio samples.
// We let ffmpeg decode the input format and write it out as raw
// 32-bit float little-endian @ 16 kHz mono. Then we read the buffer
// and map it 1-to-1 onto a Float32Array.
/**
 * @param {string} audioPath
 * @param {string} tmpRaw
 * @param {number} [maxSec] stop decoding after this many seconds (ffmpeg `-t`)
 */
function decodeArgs(audioPath, tmpRaw, maxSec) {
    return buildAudioArgs({
        input: audioPath,
        output: tmpRaw,
        channels: 1,
        sampleRate: 16000,
        codec: 'pcm_f32le',
        format: 'f32le',
        durationSec: maxSec,
    });
}

/**
 * @param {string} audioPath
 * @param {number} [maxSec] decode at most this many seconds of audio
 */
async function decodeAudioToFloat32(audioPath, maxSec) {
    const tmpRaw = path.join(os.tmpdir(), `whisper-${crypto.randomUUID()}.f32`);

    try {
        await runFfmpeg(decodeArgs(audioPath, tmpRaw, maxSec));
    } catch (err) {
        // ffmpeg writes as it goes, so a mid-run failure (corrupt input,
        // unsupported codec) leaves a partial raw dump behind. At 16 kHz mono
        // float that is ~64 KB per audio-second — a long meeting failing on
        // every retry filled the pod's tmpfs.
        try { await fs.promises.unlink(tmpRaw); } catch (err) { bestEffort('core/voice/localWhisper:decodeAudioToFloat32', err); /* never created */ }
        throw err;
    }

    /** @type {NonSharedBuffer} */
    let audioBuf;
    try {
        audioBuf = await fs.promises.readFile(tmpRaw);
    } finally {
        try { fs.unlinkSync(tmpRaw); } catch (_) { ignoreGone('voice/localWhisper:unlinkRaw', _); }
    }

    // Buffer → Float32Array via underlying ArrayBuffer (no copy).
    const samples = new Float32Array(
        audioBuf.buffer,
        audioBuf.byteOffset,
        audioBuf.byteLength / Float32Array.BYTES_PER_ELEMENT,
    );
    return samples;
}

/**
 * Decode for the CPU model, refusing a recording over the duration cap.
 *
 * The decode stops one second past the cap (ffmpeg `-t`): that is enough to
 * tell "too long" apart, and it bounds the raw dump on disk and the Buffer in
 * memory (64 KB per audio second) however long the upload is. Without it a
 * multi-hour recording was decoded whole before the cap check rejected it, and
 * past ~9 h the 2 GiB readFile limit turned "too long" into "model unavailable".
 *
 * @param {string} audioPath
 * @param {number} [capSec]
 * @returns {Promise<Float32Array<ArrayBuffer>>}
 * @throws {Error & { code: 'local_whisper_too_long' }} when the audio is longer than `capSec`
 */
async function decodeWithinCap(audioPath, capSec = LOCAL_WHISPER_MAX_DURATION_SEC) {
    const samples = await decodeAudioToFloat32(audioPath, capSec + 1);
    if (samples.length / 16000 > capSec) {
        const e = /** @type {Error & { code?: string }} */ (new Error(`Audio too long for local model (over the ${capSec}s cap)`));
        e.code = 'local_whisper_too_long';
        throw e;
    }
    return samples;
}

// ── Public API ────────────────────────────────────────────────────────

/**
 * Transcribe an audio file on local CPU.
 *
 * @param {string} audioPath  Absolute path to a temp file. Any format ffmpeg can read.
 * @param {{ language?: string, returnTimestamps?: boolean }} [options]
 *   `language`: BCP-47 hint (nl|en|...); defaults to 'nl'; `returnTimestamps`: Emit segment timing;
 *   defaults to true
 * @returns {Promise<{ text, segments, language, durationSec, provider } | null>}
 *          null when the model is unavailable / disabled — caller fails open
 *          with a clear message and a "retry on cloud" affordance.
 */
async function transcribeLocally(audioPath, options = {}) {
    const language = options.language || 'nl';
    const langHint = LANGUAGE_HINTS[language] || language;

    if (!audioPath || !fs.existsSync(audioPath)) {
        throw new Error('Audio file not found');
    }

    // NPU first. It is a better model (large-v3-turbo vs base), roughly 7x
    // realtime, and it runs off the GPU so the chat model is unaffected. Returns
    // null when the service is disabled or unreachable, which drops through to
    // the CPU model below. `npu_whisper_too_long` is deliberately NOT caught:
    // the CPU model has a far lower cap, so retrying it there is pointless.
    try {
        const { transcribeWithNpu } = require('./npuWhisper');
        const npu = await transcribeWithNpu(audioPath, { language: options.language });
        if (npu) return npu;
    } catch (err) {
        if (err?.code === 'npu_whisper_too_long') throw err;
        log.warn('[LocalWhisper] NPU path unavailable:', /** @type {Error} */ (err).message);
    }

    const transcriber = await getPipeline();
    if (!transcriber) return null;

    /** @type {Float32Array<ArrayBuffer>} */
    let samples;
    try {
        samples = await decodeWithinCap(audioPath);
    } catch (err) {
        if (err?.code === 'local_whisper_too_long') throw err;
        log.warn('[LocalWhisper] ffmpeg decode failed:', /** @type {Error} */ (err).message);
        return null;
    }

    const durationSec = samples.length / 16000;

    let raw;
    try {
        raw = await runSerialized(() =>
            withTimeout(
                transcriber(samples, {
                    language: langHint,
                    task: 'transcribe',
                    return_timestamps: options.returnTimestamps !== false,
                    chunk_length_s: 30,        // Whisper's native window
                    stride_length_s: 5,        // overlap to merge boundaries cleanly
                }),
                LOCAL_WHISPER_TIMEOUT_MS,
                'LocalWhisper inference',
            )
        );
    } catch (err) {
        log.warn('[LocalWhisper] inference failed:', /** @type {Error} */ (err).message);
        return null;
    }
    markUsed('whisper');

    const text = (raw?.text || '').trim();
    const chunks = Array.isArray(raw?.chunks) ? raw.chunks : [];

    // Map Whisper chunks → de algemene segment-shape die de pipeline gebruikt.
    const segments = chunks
        .filter(c => c?.text && c.timestamp)
        .map(c => ({
            text: String(c.text).trim(),
            start: Number(c.timestamp?.[0] ?? 0),
            end: Number(c.timestamp?.[1] ?? c.timestamp?.[0] ?? 0),
            speakerId: 'speaker_0',
        }));

    // If there are no chunks (e.g. a very short clip) we still make one segment
    // of the whole text so that downstream code does not break.
    if (segments.length === 0 && text) {
        segments.push({ text, start: 0, end: durationSec, speakerId: 'speaker_0' });
    }

    return {
        text,
        segments,
        language,
        durationSec: Math.round(durationSec),
        provider: 'local-whisper',
    };
}

/**
 * Background pre-warm so the first upload doesn't pay the model-download
 * latency. Never throws. The session build blocks the main thread for seconds
 * on a small host, so boot/cpuPipelineWarmup.js decides when, and whether, to
 * call it; the returned promise settles when the model is loaded (or failed).
 */
function warmLocalWhisper() {
    return getPipeline().then(() => undefined, (e) => bestEffort('core/voice/localWhisper:warmLocalWhisper', e));
}

module.exports = {
    transcribeLocally,
    warmLocalWhisper,
    LOCAL_WHISPER_MODEL_ID,
    _decodeArgs: decodeArgs, // exported for tests
    _decodeWithinCap: decodeWithinCap, // exported for tests
    _limits: {
        maxDurationSec: LOCAL_WHISPER_MAX_DURATION_SEC,
        timeoutMs:      LOCAL_WHISPER_TIMEOUT_MS,
        wasmThreads:    LOCAL_WHISPER_WASM_THREADS,
    },
};
