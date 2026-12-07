// @typecheck
/**
 * Google Vertex AI Provider Adapter
 *
 * Extends GoogleProvider — inherits all message normalization, streaming,
 * tool/function calling, thinking, and image generation logic.
 * Only difference: SDK initialization uses `vertexai: true` with
 * project/location + service account credentials.
 *
 * Authentication (in order of priority):
 * 1. Service account JSON key (configured via UI, stored in config)
 * 2. Application Default Credentials (ADC) as fallback
 */

const GoogleProvider = require('./google');
const log = require('../../telemetry/log');
const { fallback, bestEffort } = require('../../utils/bestEffort');

/**
 * Without a configured location: the EU multi-region. Current Gemini models
 * run on `global`, `us` and `eu` only, not in single regions such as
 * europe-west4, and `eu` keeps the data in the EU (the SDK maps it to
 * aiplatform.eu.rep.googleapis.com). Multi-region endpoints need Gemini 3 or
 * newer; an older model needs an explicit region.
 */
const DEFAULT_VERTEX_LOCATION = 'eu';

/** @param {{ location?: string }} options */
function vertexLocation(options) {
    return options.location || process.env.GOOGLE_CLOUD_LOCATION || DEFAULT_VERTEX_LOCATION;
}

let warnedGlobal = false;
/** `global` gives no regional isolation or data-residency guarantee: say so once. */
function warnGlobalOnce() {
    if (warnedGlobal) return;
    warnedGlobal = true;
    log.warn('[GoogleVertex] location is "global": Google gives no data-residency guarantee there; use "eu" to keep requests in the EU');
}

class GoogleVertexProvider extends GoogleProvider {
    constructor() {
        super();
        this.name = 'google-vertex';
    }

    // ─── SDK Client (Vertex AI mode) ─────────────────────────────

    /**
     * Create a Vertex AI client.
     * apiKey is ignored — auth comes from service account key or ADC.
     * project, location, and serviceAccountKey come from provider config (passed via options).
     */
    createClient(apiKey, options = {}) {
        const { GoogleGenAI } = require('@google/genai');

        const project = options.project || process.env.GOOGLE_CLOUD_PROJECT;
        const location = vertexLocation(options);

        if (!project) {
            throw new Error('Google Vertex AI requires a project ID. Configure it in AI Settings → API Keys.');
        }

        log.info(`[GoogleVertex] Creating client for project=${project}, location=${location}`);
        if (location === 'global') warnGlobalOnce();

        const clientConfig = {
            vertexai: true,
            project,
            location,
        };

        // Use service account key if provided (enables full UI-based setup)
        if (options.serviceAccountKey) {
            try {
                const credentials = typeof options.serviceAccountKey === 'string'
                    ? JSON.parse(options.serviceAccountKey)
                    : options.serviceAccountKey;

                clientConfig.googleAuthOptions = { credentials };
                log.info(`[GoogleVertex] Using service account ${log.textForLog(credentials.client_email)}`);
            } catch (e) {
                log.error('[GoogleVertex] Failed to parse service account key:', /** @type {Error} */ (e).message);
                throw new Error('Invalid service account JSON key. Please check the format.');
            }
        }

        return new GoogleGenAI(clientConfig);
    }

    // chat, stream and generateImage are inherited unchanged (passing options
    // to this.createClient), which also gives Vertex the thought_signature,
    // stop_reason and reasoning-token accounting its old copies were missing.


    /**
     * List models via Vertex AI SDK.
     * Supplements API results with well-known Gemini models since the
     * Vertex AI models.list() endpoint doesn't return all available models.
     *
     * If no credentials are configured (no service account key and no ADC),
     * returns only the well-known models without making an API call.
     */
    async listModels(apiKey, baseUrl, options = {}) {
        // Current Vertex line-up (checked 2026-12-07 against Google's model
        // list): no 2.0 ids (shut down) and no dated previews.
        const knownModels = [
            { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
            { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
            { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
            { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
            { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash' },
            { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite' },
            { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash-Lite' },
            { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro (preview)' },
            { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
            { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
            { id: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash-Lite' },
        ];

        // Skip API call if no credentials are available — avoids noisy auth errors
        const hasServiceAccountKey = !!(options.serviceAccountKey);
        const hasADC = !!(process.env.GOOGLE_APPLICATION_CREDENTIALS);
        if (!hasServiceAccountKey && !hasADC) {
            log.info(`[GoogleVertex] No credentials configured — returning ${knownModels.length} well-known models (skipping API call)`);
            return knownModels;
        }

        try {
            const ai = this.createClient(apiKey, options);
            /** @type {{ id: string; name: string; }[]} */
            const models = [];

            // The SDK pager walks every page by itself in the for-await below.
            const result = await ai.models.list({ config: { pageSize: 300 } });

            for await (const model of result) {
                let id = model.name || '';
                const match = id.match(/models\/(.+)$/);
                if (match) id = match[1];

                models.push({
                    id,
                    name: model.displayName || id,
                });
            }

            // Supplement with well-known Gemini models not returned by the API
            const existingIds = new Set(models.map(m => m.id));
            let added = 0;
            for (const known of knownModels) {
                if (!existingIds.has(known.id)) {
                    models.push(known);
                    added++;
                }
            }

            log.info(`[GoogleVertex] Found ${models.length} models (${models.length - added} from API, ${added} supplemented)`);
            return models;
        } catch (e) {
            log.error('[GoogleVertex] SDK listModels failed:', /** @type {Error} */ (e).message);
            return knownModels;
        }
    }

    /** Seam for tests: the v1alpha client Lyria needs. */
    _createMusicClient(GoogleGenAI, clientConfig) {
        return new GoogleGenAI(clientConfig);
    }

    /**
     * Generate music via Vertex AI (Lyria RealTime).
     */
    async generateMusic(apiKey, prompt, options = {}) {
        const { GoogleGenAI } = require('@google/genai');

        const project = options.project || process.env.GOOGLE_CLOUD_PROJECT;
        // The configured location, like every other Vertex call: a hard
        // us-central1 sent EU prompts to the US when none was set.
        const location = vertexLocation(options);

        const clientConfig = {
            vertexai: true,
            project,
            location,
            httpOptions: { apiVersion: 'v1alpha' },
        };

        if (options.serviceAccountKey) {
            try {
                const credentials = typeof options.serviceAccountKey === 'string'
                    ? JSON.parse(options.serviceAccountKey)
                    : options.serviceAccountKey;
                clientConfig.googleAuthOptions = { credentials };
            } catch (e) { fallback('core/providers/googleVertex:GoogleVertexProvider.generateMusic', e); /* ignore */ }
        }

        // We need a custom client for music (v1alpha), so we replicate parent logic
        // with Vertex credentials
        const ai = this._createMusicClient(GoogleGenAI, clientConfig);

        const durationMs = (options.durationSeconds || 10) * 1000;
        const bpm = options.bpm || 90;
        const temperature = options.temperature || 1.0;

        log.info(`[GoogleVertex] Music generation: "${log.textForLog(prompt)}" (${durationMs / 1000}s, ${bpm} BPM)`);

        /** @type {Buffer[]} */
        const audioChunks = [];
        /** @type {import('@google/genai').LiveMusicSession | null} */
        let session = null;
        /** @type {NodeJS.Timeout | undefined} */
        let timer;

        try {
            // The SDK streams through callbacks (there is no session.receive()).
            // `done` settles when the duration timer fires or the socket closes;
            // an error before any audio rejects it, an error after keeps the partial audio.
            /** @type {(() => void) | undefined} */
            let finish;
            /** @type {((e: Error) => void) | undefined} */
            let fail;
            const done = new Promise((resolve, reject) => { finish = () => resolve(undefined); fail = reject; });
            // onerror can reject `done` while the setup below still awaits: handled here, so that
            // is never an unhandled rejection. `await done` still throws it.
            done.catch((e) => bestEffort('core/providers/googleVertex:GoogleVertexProvider.generateMusic#done', e));

            session = await ai.live.music.connect({
                model: 'models/lyria-realtime-exp',
                callbacks: {
                    onmessage: (message) => {
                        for (const c of message.serverContent?.audioChunks || []) {
                            if (c.data) audioChunks.push(Buffer.from(c.data, 'base64'));
                        }
                    },
                    onerror: (e) => {
                        const msg = String((e && 'message' in e && e.message) || e);
                        log.error('[GoogleVertex] Lyria RealTime error:', msg);
                        if (audioChunks.length === 0) fail?.(new Error(msg));
                        else finish?.();
                    },
                    onclose: () => finish?.(),
                },
            });

            const weightedPrompts = options.weightedPrompts || [
                { text: prompt, weight: 1.0 },
            ];

            await session.setWeightedPrompts({ weightedPrompts });
            await session.setMusicGenerationConfig({
                musicGenerationConfig: { bpm, temperature },
            });

            session.play();

            timer = setTimeout(() => finish?.(), durationMs);
            await done;
        } catch (err) {
            const msg = /** @type {Error} */ (err).message;
            log.error('[GoogleVertex] Lyria RealTime error:', msg);
            if (audioChunks.length === 0) throw new Error(`Music generation failed: ${msg}`);
        } finally {
            clearTimeout(timer);
            try { session?.close(); } catch (e) { bestEffort('core/providers/googleVertex:GoogleVertexProvider.generateMusic#2', e); /* ignore */ }
        }

        if (audioChunks.length === 0) return { audioBase64: null, mimeType: 'audio/wav' };

        const pcmData = Buffer.concat(audioChunks);
        const wavBuffer = this._writeWavHeader(pcmData);

        log.info(`[GoogleVertex] Music generated: ${audioChunks.length} chunks, ${(wavBuffer.length / 1024).toFixed(0)} KB`);

        return { audioBase64: wavBuffer.toString('base64'), mimeType: 'audio/wav' };
    }

    /**
     * Generate a video via Vertex AI (Veo 3.1).
     */
    async generateVideo(apiKey, prompt, options = {}) {
        const ai = this.createClient(apiKey, options);
        const model = options.model || 'veo-3.1-generate-001';

        log.info(`[GoogleVertex] Video generation: "${log.textForLog(prompt)}" (model: ${model})`);

        let operation = await ai.models.generateVideos({
            model,
            prompt,
            config: {
                aspectRatio: options.aspectRatio || '16:9',
                durationSeconds: options.durationSeconds || 8,
                resolution: options.resolution || '720p',
                numberOfVideos: 1,
                enhancePrompt: true,
            },
        });

        const maxPollTime = 5 * 60 * 1000;
        const pollInterval = 5000;
        const startTime = Date.now();

        while (!operation.done) {
            if (Date.now() - startTime > maxPollTime) {
                throw new Error('Video generation timed out after 5 minutes');
            }
            await new Promise(r => setTimeout(r, pollInterval));
            operation = await ai.operations.get({ operation });
            log.info(`[GoogleVertex] Video polling... ${((Date.now() - startTime) / 1000).toFixed(0)}s elapsed`);
        }

        const generated = operation.response?.generatedVideos?.[0];
        if (!generated?.video) {
            return { videoBase64: null, mimeType: 'video/mp4' };
        }

        // Vertex normally returns the bytes inline; only a storage URI needs a download,
        // and files.download writes to a path (it returns nothing).
        let videoBase64 = generated.video.videoBytes || null;
        if (!videoBase64) {
            const fs = require('fs');
            const os = require('os');
            const path = require('path');
            const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vertex-video-'));
            const filePath = path.join(dir, 'video.mp4');
            try {
                await ai.files.download({ file: generated.video, downloadPath: filePath });
                videoBase64 = (await fs.promises.readFile(filePath)).toString('base64');
            } finally {
                await fs.promises.rm(dir, { recursive: true, force: true });
            }
        }

        log.info(`[GoogleVertex] Video generated: ${(videoBase64.length * 0.75 / 1024 / 1024).toFixed(1)} MB`);

        return { videoBase64, mimeType: 'video/mp4' };
    }
}

module.exports = GoogleVertexProvider;

