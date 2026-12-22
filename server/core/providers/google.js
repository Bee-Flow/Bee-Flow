// @typecheck
/**
 * Google Provider Adapter
 *
 * 100% SDK-based — uses the official `@google/genai` package for ALL API calls.
 * No raw fetch, no manual SSE parsing.
 *
 * Supports:
 * - Text generation (Gemini 2.5 / 3.x Pro / Flash)
 * - Streaming via SDK
 * - Tool / function calling (OpenAI format ↔ Google functionDeclarations)
 * - Thinking / reasoning mode (thinkingBudget for 2.5, thinkingLevel for 3+)
 * - Image generation (Nano Banana 2 / gemini-3.1-flash-image)
 * - Model listing
 */

const BaseProvider = require('./base');
const { inlineInternalImages } = require('../documents/imageInline');
const log = require('../../telemetry/log');
const { normalizeUsage, inheritCacheReadReported } = require('./usageNormalizer');
const { GoogleStreamCalls } = require('./googleStreamCalls.mts');
const { bestEffort } = require('../../utils/bestEffort');
const { normalizeGoogleMessages } = require('./googleMessages.mts');

const {
    describeGeminiModel, nearestGeminiLevel, clampGeminiBudget, geminiSupportsThinking,
} = require('./geminiModels.mts');
const { qualifiesForStrict } = require('./openaiModelCaps');

// Effort labels → thinkingBudget for the Gemini 2.5 family (clamped per model
// by clampGeminiBudget).
/** @type {Record<string, number>} */
const THINKING_BUDGET_MAP = {
    minimal: 128,
    low: 1024,
    medium: 4096,
    high: 16384,
    xhigh: 32768,
    none: 0,
};

// Output room for thought tokens per thinking level. On Gemini the output
// limit COUNTS thought tokens, so a 4096-token answer budget with 'medium'
// thinking could be spent on thinking alone and come back empty (MAX_TOKENS).
// The adapter adds this on top of the caller's maxTokens, capped at the model
// ceiling. A level is a hint, not a budget, so these are allowances.
/** @type {Record<string, number>} */
const LEVEL_HEADROOM = {
    minimal: 1024,
    low: 4096,
    medium: 8192,
    high: 16384,
    xhigh: 32768,
};
// Gemini 2.5 with dynamic thinking (no budget sent).
const DYNAMIC_BUDGET_HEADROOM = 8192;

/**
 * One AbortSignal for the caller's signal and the adapter's own time-out,
 * either of which may be absent.
 * @param {AbortSignal | null | undefined} a
 * @param {AbortSignal | null | undefined} b
 * @returns {AbortSignal | undefined}
 */
function combinedSignal(a, b) {
    if (a && b) return AbortSignal.any([a, b]);
    return a || b || undefined;
}

class GoogleProvider extends BaseProvider {
    constructor() {
        super('google');
    }

    // ─── SDK Client ──────────────────────────────────────────────

    createClient(apiKey, options = {}) {   // eslint-disable-line no-unused-vars
        // `options` is accepted (and ignored here) so subclasses like Vertex can
        // override createClient to read project/location/serviceAccountKey from
        // it, while the inherited chat/stream/generateImage below stay shared.
        const { GoogleGenAI } = require('@google/genai');
        return new GoogleGenAI({ apiKey });
    }

    // Prompt caching: use Google's implicit prefix cache on the Developer API;
    // hit discounts and token floors vary by model. Vertex has a separate
    // explicit cache API, which this inherited GenerateContent adapter does
    // not manage. An explicit cache keyed on the system prompt was recreated
    // nearly every turn (the per-turn block changes every minute), cost an extra call
    // before the first token plus an hour of storage nobody recorded, and was
    // shared across API keys of different projects. What keeps the implicit
    // cache hitting is a byte-stable prefix: see googleMessages.mts, which
    // folds the per-turn system block into the last user turn.

    // ─── Model Helpers ───────────────────────────────────────────

    /**
     * @param {string} modelId
     */
    supportsReasoning(modelId) {
        return geminiSupportsThinking(modelId);
    }

    supportsVision(_modelId) {
        // All Gemini models support vision/multimodal input
        return true;
    }

    /**
     * Native structured output (responseJsonSchema) from Gemini 2.5 on, for a
     * closed schema: the same strict-qualified shapes the other adapters
     * enforce natively. Looser schemas keep the forced-tool route.
     * @param {string} modelId
     * @param {unknown} [schema]
     */
    supportsStructuredOutput(modelId, schema) {
        if (describeGeminiModel(modelId).generation < 2.5) return false;
        return schema === undefined || qualifiesForStrict(schema);
    }

    /**
     * @param {string} modelId
     */
    isImageModel(modelId) {
        return describeGeminiModel(modelId).image;
    }

    // ─── Message Normalization ───────────────────────────────────
    // Convert from OpenAI message format to Google GenAI contents format

    /**
     * @param {any[]} messages
     * @param {string} [modelId] Gemini 3+ fills missing thought signatures in the current turn
     */
    normalizeMessages(messages, modelId) {
        return normalizeGoogleMessages(messages, { modelId });
    }

    // ─── Tool Conversion ─────────────────────────────────────────
    // Convert OpenAI-format tools to Google functionDeclarations

    _convertTools(options) {
        if (!options.tools || options.tools.length === 0) return null;

        const functionDeclarations = [];
        for (const tool of options.tools) {
            if (tool.type === 'function' && tool.function) {
                functionDeclarations.push({
                    name: tool.function.name,
                    description: tool.function.description || '',
                    parametersJsonSchema: tool.function.parameters || undefined,
                });
            }
        }

        if (functionDeclarations.length === 0) return null;

        return [{ functionDeclarations }];
    }

    /**
     * functionCallingConfig for a tool choice: 'none', 'required'/'any', or a
     * named tool ({type:'function',function:{name}} or {type:'tool',name}),
     * which becomes ANY restricted to that one function. 'auto' needs none.
     * @param {unknown} toolChoice
     */
    _toolConfig(toolChoice) {
        if (toolChoice === 'none') return { functionCallingConfig: { mode: 'NONE' } };
        if (toolChoice === 'required' || toolChoice === 'any') return { functionCallingConfig: { mode: 'ANY' } };
        if (toolChoice && typeof toolChoice === 'object') {
            const tc = /** @type {{ name?: string, function?: { name?: string } }} */ (toolChoice);
            const name = tc.function?.name || tc.name;
            if (name) return { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [name] } };
        }
        return null;
    }

    // ─── Build Config ────────────────────────────────────────────

    /**
     * @param {string} model
     */
    _buildGenerateConfig(model, options = {}) {
        /** @type {Record<string, any>} */
        const config = {};

        if (options.temperature !== undefined) {
            config.temperature = options.temperature;
        }

        // ─── Tools ───────────────────────────────────────────────
        const googleTools = this._convertTools(options);
        if (googleTools) {
            config.tools = googleTools;
            const toolConfig = this._toolConfig(options.toolChoice);
            if (toolConfig) config.toolConfig = toolConfig;
        }

        // ─── Structured output ───────────────────────────────────
        const rf = options.responseFormat;
        if (rf?.type === 'json_schema' && rf.json_schema?.schema) {
            config.responseMimeType = 'application/json';
            config.responseJsonSchema = rf.json_schema.schema;
        } else if (rf?.type === 'json_object') {
            config.responseMimeType = 'application/json';
        }

        // ─── Thinking / Reasoning ────────────────────────────────
        const thinking = this._thinkingConfig(model, options);
        if (thinking.config) config.thinkingConfig = thinking.config;

        // On Gemini the output limit includes thought tokens: room for them
        // comes on top of the answer budget, up to the model's ceiling.
        if (options.maxTokens !== undefined) {
            const ceiling = describeGeminiModel(model).maxOutputTokens;
            const withRoom = Math.min(options.maxTokens + thinking.headroom, ceiling);
            config.maxOutputTokens = Math.max(options.maxTokens, withRoom);
        }

        return config;
    }

    /**
     * The thinkingConfig for this model and request, and the output headroom
     * its thought tokens need. Levels and budgets come from the Gemini
     * catalogue: a level the model does not list is mapped onto the nearest
     * one it does, a budget is clamped into the model's range.
     * @param {string} model
     * @returns {{ config: Record<string, any> | null, headroom: number }}
     */
    _thinkingConfig(model, options = {}) {
        const { thinking } = describeGeminiModel(model);
        if (thinking.kind === 'level') {
            const wanted = this._wantedLevel(options);
            if (!wanted) {
                // The model's own default level applies; it still needs room.
                return { config: null, headroom: LEVEL_HEADROOM[thinking.defaultLevel] || 0 };
            }
            const off = wanted === 'none';
            const level = off ? thinking.levels[0] : nearestGeminiLevel(model, wanted);
            log.info(`[Google] thinking: level=${level}`);
            return { config: { includeThoughts: !off, thinkingLevel: level }, headroom: LEVEL_HEADROOM[level] || 0 };
        }
        if (thinking.kind === 'budget') {
            /** @type {number | null} */
            let requested = null;
            if (options.budgetTokens !== undefined && options.budgetTokens >= 0) requested = options.budgetTokens;
            else if (options.reasoningEffort) requested = THINKING_BUDGET_MAP[options.reasoningEffort] ?? 4096;
            if (requested === null) return { config: null, headroom: DYNAMIC_BUDGET_HEADROOM };
            const budget = /** @type {number} */ (clampGeminiBudget(model, requested));
            log.info(`[Google] thinking: budget=${budget}`);
            return { config: { includeThoughts: budget > 0, thinkingBudget: budget }, headroom: budget };
        }
        return { config: null, headroom: 0 };
    }

    /**
     * The level a request asks for: an explicit thinkingLevel, else the
     * reasoning effort, else one derived from a token budget. 'none' means
     * "as little as the model allows". Null when the request says nothing.
     * @returns {string | null}
     */
    _wantedLevel(options = {}) {
        if (options.thinkingLevel) return options.thinkingLevel;
        if (options.reasoningEffort) return options.reasoningEffort;
        if (options.budgetTokens !== undefined) {
            if (options.budgetTokens === 0) return 'none';
            if (options.budgetTokens <= 1024) return 'low';
            if (options.budgetTokens <= 4096) return 'medium';
            return 'high';
        }
        return null;
    }

    // ─── Extract tool calls from response ────────────────────────

    _extractToolCalls(response) {
        const parts = response.candidates?.[0]?.content?.parts;
        if (!parts) return null;

        // Gemini 3.x can attach the thought_signature to an adjacent thought
        // part instead of the functionCall part. The docs require replaying
        // the FULL content as received, so we fall back to a part-wide scan.
        let fallbackSig = null;
        for (const part of parts) {
            const sig = part.thoughtSignature || /** @type {{ thought_signature?: string }} */ (part).thought_signature;
            if (sig) { fallbackSig = sig; break; }
        }

        const toolCalls = [];
        for (const part of parts) {
            if (part.functionCall) {
                const tc = {
                    id: `call_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                    type: 'function',
                    function: {
                        name: part.functionCall.name,
                        arguments: JSON.stringify(part.functionCall.args || {}),
                    },
                };
                const sig = part.thoughtSignature || part.thought_signature || (toolCalls.length === 0 ? fallbackSig : null);
                if (sig) {
                    tc._thought_signature = sig;
                }
                toolCalls.push(tc);
            }
        }

        if (toolCalls.length > 0) {
            // Capture the raw SDK parts on the first tool call. normalizeMessages
            // replays these verbatim on the next turn so Gemini 3.x signatures
            // (which may live on a thought part, not the functionCall) survive
            // our OpenAI-shaped bridge.
            toolCalls[0]._raw_content_parts = parts;
        }

        return toolCalls.length > 0 ? toolCalls : null;
    }

    // ─── High-Level API (all SDK) ────────────────────────────────

    /**
     * Non-streaming chat via SDK.
     * baseUrl is accepted for interface compatibility but ignored — SDK handles it.
     * @param {string} model
     */
    async chat(apiKey, baseUrl, model, messages, options = {}) {
        const ai = this.createClient(apiKey, options);
        // fileData only accepts File API / YouTube URIs, so our own storage URLs
        // have to be turned into inlineData bytes first (see core/imageInline.js).
        const { systemInstruction, contents } = this.normalizeMessages(await inlineInternalImages(messages), model);
        const timeout = this._requestTimeout(options.timeoutMs);
        const signal = combinedSignal(options.signal, timeout.controller?.signal);
        const config = /** @type {Record<string, any>} */ ({ ...this._buildGenerateConfig(model, options), abortSignal: signal });

        log.info(`[${this.name || 'Google'}] SDK chat for model:`, model);

        const params = {
            model,
            contents,
            config: systemInstruction ? { ...config, systemInstruction } : config,
        };

        let response;
        try {
            response = await ai.models.generateContent(/** @type {any} */ (params)); // SDK wants its enums; the REST strings are identical
        } finally {
            timeout.clear();
        }

        // Extract text from response (skip thinking parts)
        let textContent = '';
        if (response.candidates?.[0]?.content?.parts) {
            for (const part of response.candidates[0].content.parts) {
                if (part.text && !part.thought) {
                    textContent += part.text;
                }
            }
        } else if (response.text) {
            textContent = response.text;
        }

        // Extract tool calls (functionCall parts → OpenAI format)
        const toolCalls = this._extractToolCalls(response);

        return {
            content: textContent || null,
            toolCalls,
            // Normalised like the streaming path (thoughts folded into the
            // completion, cached count, tool-use prompt tokens, modalities).
            // Inherited unchanged by GoogleVertexProvider.
            usage: normalizeUsage(this.name, response.usageMetadata),
            raw: response,
        };
    }

    /**
     * Streaming chat via SDK.
     * baseUrl is accepted for interface compatibility but ignored.
     * @param {string} model
     */
    async stream(apiKey, baseUrl, model, messages, options = {}, onEvent) {
        const ai = this.createClient(apiKey, options);
        // See chat(): stored images are inlined before normalization.
        const { systemInstruction, contents } = this.normalizeMessages(await inlineInternalImages(messages), model);
        // The caller's signal (a closed tab, a stopped turn) ends the stream at
        // Google too, so no output is generated and billed after a stop; the
        // stall watchdog ends a stream that stops sending.
        const watchdog = this._stallWatchdog(options.timeoutMs);
        const signal = combinedSignal(options.signal, watchdog.controller?.signal);
        const config = { ...this._buildGenerateConfig(model, options), abortSignal: signal };

        log.info(`[${this.name || 'Google'}] SDK streaming for model:`, model);

        const params = {
            model,
            contents,
            config: systemInstruction ? { ...config, systemInstruction } : config,
        };

        let textChunks = 0;
        let thinkingChunks = 0;
        /** @type {Record<string, any> | null} */
        let streamUsage = null;
        const calls = new GoogleStreamCalls();
        let streamFinishReason = null;
        let thinkingOpen = false;
        let streamFailed = false;
        const thinkingPartId = 'gemini-0';

        try {
            const response = await ai.models.generateContentStream(/** @type {any} */ (params)); // SDK wants its enums; the REST strings are identical

            for await (const chunk of response) {
                watchdog.arm();
                // Capture usage metadata (available on chunks, last one has totals)
                if (chunk.usageMetadata) {
                    const thoughts = chunk.usageMetadata.thoughtsTokenCount || 0;
                    const candidates = chunk.usageMetadata.candidatesTokenCount || 0;
                    // Same normaliser as the non-streaming chat(). Gemini reports
                    // candidatesTokenCount = visible output only; thoughts are
                    // billed at the output rate, so they are folded into
                    // completion_tokens there.
                    // The last chunk may contain only the output totals. Retain the
                    // input and cache reading, including an explicit measured zero.
                    const current = normalizeUsage(this.name, chunk.usageMetadata);
                    current.cached_tokens = Math.max(current.cached_tokens, streamUsage?.cached_tokens ?? 0);
                    current.prompt_tokens = Math.max(current.prompt_tokens, streamUsage?.prompt_tokens ?? 0);
                    current.total_tokens = Math.max(current.total_tokens, current.prompt_tokens + current.completion_tokens);
                    streamUsage = inheritCacheReadReported(current, streamUsage);
                    // Log cache hits for monitoring
                    if (chunk.usageMetadata.cachedContentTokenCount > 0) {
                        log.info(`[Google] Cache hit: ${chunk.usageMetadata.cachedContentTokenCount} cached tokens`);
                    }
                    if (thoughts > 0) {
                        log.info(`[Google] Thinking: ${thoughts} thought tokens (visible: ${candidates})`);
                    }
                }
                // Capture finish reason from final candidate
                const finishReason = chunk.candidates?.[0]?.finishReason;
                if (finishReason) streamFinishReason = finishReason;
                if (chunk.candidates?.[0]?.content?.parts) {
                    const parts = chunk.candidates[0].content.parts;
                    for (const part of parts) {
                        calls.add(part);
                        if (part.thought && part.text) {
                            if (!thinkingOpen) {
                                thinkingOpen = true;
                                onEvent('thinking_start', { partId: thinkingPartId });
                            }
                            thinkingChunks++;
                            onEvent('thinking', { text: part.text, partId: thinkingPartId });
                        } else if (part.text) {
                            // Closing thinking on first text token is correct: Gemini interleaves
                            // thought parts and answer parts, but once answer tokens start, thinking
                            // has finished for this turn.
                            if (thinkingOpen) {
                                thinkingOpen = false;
                                onEvent('thinking_stop', { partId: thinkingPartId });
                            }
                            textChunks++;
                            onEvent('text', { text: part.text });
                        } else if (part.inlineData) {
                            // Image response from image models
                            onEvent('image', {
                                data: part.inlineData.data,
                                mimeType: part.inlineData.mimeType,
                            });
                        }
                    }
                }
            }
        } catch (err) {
            streamFailed = true;
            if (options.signal?.aborted) {
                // The caller stopped the turn: a clean end, not a provider error.
                log.info('[Google] Stream stopped by the caller');
            } else {
                log.error('[Google] Stream error:', /** @type {Error} */ (err).message);
                if (err.status) log.error('[Google] Error status:', err.status);
                // Log full error details for debugging
                if (err.errorDetails) log.error('[Google] Error details:', JSON.stringify(err.errorDetails));
                onEvent('error', { error: `Google API error: ${/** @type {Error} */ (err).message}` });
            }
        } finally {
            watchdog.clear();
        }

        // Ensure thinking is closed — covers streams that end while still in thinking phase.
        if (thinkingOpen) {
            onEvent('thinking_stop', { partId: thinkingPartId });
        }

        if (streamFinishReason) {
            streamUsage = streamUsage || {};
            streamUsage.stop_reason = streamFinishReason;
        }
        if (!streamFailed) calls.complete(onEvent, signal);
        log.info(`[Google] Stream complete — ${textChunks} text chunks, ${thinkingChunks} thinking chunks`);
        onEvent('done', streamUsage || {});
    }

    /**
     * Generate an image using Nano Banana 2 (gemini-3.1-flash-image) unless options.model names another.
     * This is a standalone method — not part of the standard chat flow.
     *
     * @param {string} apiKey
     * @param {string} prompt
     * @param {{ model?: string, aspectRatio?: string, thinkingLevel?: string }} options
     * @returns {Promise<{ text: string|null, imageBase64: string|null, mimeType: string|null }>}
     */
    async generateImage(apiKey, prompt, options = {}) {
        const ai = this.createClient(apiKey, options);
        const model = options.model || 'gemini-3.1-flash-image';

        log.info(`[${this.name || 'Google'}] Image generation for prompt:`, log.textForLog(prompt));

        const config = {
            responseModalities: ['TEXT', 'IMAGE'],
        };

        if (options.aspectRatio) {
            config.imageConfig = { aspectRatio: options.aspectRatio };
        }

        if (options.thinkingLevel) {
            config.thinkingConfig = {
                includeThoughts: true,
                thinkingLevel: options.thinkingLevel,
            };
        }

        const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config,
        });

        /** @type {string | null} */
        let text = null;
        /** @type {string | undefined | null} */
        let imageBase64 = null;
        /** @type {string | null} */
        let mimeType = null;

        if (response.candidates?.[0]?.content?.parts) {
            for (const part of response.candidates[0].content.parts) {
                if (part.text && !part.thought) {
                    text = (text || '') + part.text;
                } else if (part.inlineData) {
                    imageBase64 = part.inlineData.data;
                    mimeType = part.inlineData.mimeType || 'image/png';
                }
            }
        }

        return { text, imageBase64, mimeType };
    }

    _createMusicClient(GoogleGenAI, clientConfig) { return new GoogleGenAI(clientConfig); } // seam for tests

    /**
     * Generate music using Lyria RealTime (lyria-realtime-exp).
     * Uses callbacks-based WebSocket session, collects PCM audio chunks,
     * and returns a WAV buffer encoded as base64.
     *
     * @param {string} apiKey
     * @param {string} prompt - Music description (e.g. "lofi hiphop, chill vibes")
     * @param {{ bpm?: number, durationSeconds?: number, temperature?: number, density?: number, brightness?: number, guidance?: number, musicGenerationMode?: string, muteBass?: boolean, muteDrums?: boolean, weightedPrompts?: Array<{ text: string, weight: number }> }} options
     * @returns {Promise<{ audioBase64: string|null, mimeType: string }>}
     */
    async generateMusic(apiKey, prompt, options = {}) {
        const { GoogleGenAI } = require('@google/genai');

        // Lyria RealTime requires v1alpha API version
        const ai = this._createMusicClient(GoogleGenAI, {
            apiKey,
            httpOptions: { apiVersion: 'v1alpha' },
        });

        const durationMs = (options.durationSeconds || 10) * 1000;
        const bpm = options.bpm || 90;
        const temperature = options.temperature || 1.0;
        const density = options.density;
        const brightness = options.brightness;
        const guidance = options.guidance;
        const musicGenerationMode = options.musicGenerationMode;
        const muteBass = options.muteBass;
        const muteDrums = options.muteDrums;

        log.info(`[Google] Music generation: "${log.textForLog(prompt)}" (${durationMs / 1000}s, ${bpm} BPM)`);

        /** @type {Buffer<ArrayBuffer>[]} */
        const audioChunks = [];

        return new Promise(async (resolve, reject) => {
            let sessionClosed = false;
            /** @type {NodeJS.Timeout | undefined} */
            let timeoutHandle;
            let session = /** @type {import('@google/genai').LiveMusicSession | null} */ (null);
            // Declared BEFORE the session opens: onerror/onclose can fire while the setup still awaits.
            const finalize = () => {
                if (audioChunks.length === 0) {
                    resolve({ audioBase64: null, mimeType: 'audio/wav' });
                    return;
                }

                const pcmData = Buffer.concat(audioChunks);
                const wavBuffer = this._writeWavHeader(pcmData);

                log.info(`[Google] Music generated: ${audioChunks.length} chunks, ${(wavBuffer.length / 1024).toFixed(0)} KB`);

                resolve({
                    audioBase64: wavBuffer.toString('base64'),
                    mimeType: 'audio/wav',
                });
            };

            try {
                // Connect to Lyria RealTime with callbacks (official JS SDK pattern)
                session = await ai.live.music.connect({
                    model: 'models/lyria-realtime-exp',
                    callbacks: {
                        onmessage: (message) => {
                            if (message.serverContent?.audioChunks) {
                                for (const chunk of message.serverContent.audioChunks) {
                                    if (chunk.data) {
                                        audioChunks.push(Buffer.from(chunk.data, 'base64'));
                                    }
                                }
                            }
                        },
                        onerror: (error) => {
                            log.error('[Google] Lyria RealTime error:', error);
                            if (!sessionClosed) {
                                sessionClosed = true;
                                clearTimeout(timeoutHandle);
                                if (audioChunks.length > 0) {
                                    log.warn('[Google] Returning partial audio after error');
                                    finalize();
                                } else {
                                    reject(new Error(`Music generation failed: ${error}`));
                                }
                            }
                        },
                        onclose: () => {
                            log.info('[Google] Lyria RealTime stream closed');
                            if (!sessionClosed) {
                                sessionClosed = true;
                                clearTimeout(timeoutHandle);
                                finalize();
                            }
                        },
                    },
                });

                // Set weighted prompts
                const weightedPrompts = options.weightedPrompts || [
                    { text: prompt, weight: 1.0 },
                ];
                await session.setWeightedPrompts({ weightedPrompts });

                // Build generation config — include all Nano Banana settings
                const musicConfig = { bpm, temperature };
                if (density !== undefined && density !== null) musicConfig.density = density;
                if (brightness !== undefined && brightness !== null) musicConfig.brightness = brightness;
                if (guidance !== undefined && guidance !== null) musicConfig.guidance = guidance;
                if (musicGenerationMode) musicConfig.musicGenerationMode = musicGenerationMode;
                if (muteBass) musicConfig.muteBass = true;
                if (muteDrums) musicConfig.muteDrums = true;

                await session.setMusicGenerationConfig({ musicGenerationConfig: musicConfig });

                // Start playback
                await session.play();

                // Close session after the specified duration
                timeoutHandle = setTimeout(() => {
                    if (!sessionClosed) {
                        sessionClosed = true;
                        try { session?.close(); } catch (e) { bestEffort('core/providers/google:GoogleProvider.generateMusic', e); /* ignore */ }
                        finalize();
                    }
                }, durationMs);

            } catch (err) {
                log.error('[Google] Lyria RealTime connection error:', /** @type {Error} */ (err).message);
                sessionClosed = true; // a session that failed during setup is still open: close it
                try { session?.close(); } catch (e) { bestEffort('core/providers/google:GoogleProvider.generateMusic#2', e); }
                reject(new Error(`Music generation failed: ${/** @type {Error} */ (err).message}`));
            }
        });
    }

    /**
     * Write a WAV header around raw PCM data (16-bit, stereo).
     * @param {Buffer} pcmData
     * @param {number} [sampleRate=48000] - Sample rate (48000 for default, 44100 for Lyria)
     * @returns {Buffer}
     */
    _writeWavHeader(pcmData, sampleRate = 48000) {
        const numChannels = 2;
        const bitDepth = 16;
        const byteRate = (sampleRate * numChannels * bitDepth) / 8;
        const blockAlign = (numChannels * bitDepth) / 8;
        const dataSize = pcmData.length;
        const header = Buffer.alloc(44);

        header.write('RIFF', 0);
        header.writeUInt32LE(36 + dataSize, 4);
        header.write('WAVE', 8);
        header.write('fmt ', 12);
        header.writeUInt32LE(16, 16);
        header.writeUInt16LE(1, 20);            // PCM format
        header.writeUInt16LE(numChannels, 22);
        header.writeUInt32LE(sampleRate, 24);
        header.writeUInt32LE(byteRate, 28);
        header.writeUInt16LE(blockAlign, 32);
        header.writeUInt16LE(bitDepth, 34);
        header.write('data', 36);
        header.writeUInt32LE(dataSize, 40);

        return Buffer.concat([header, pcmData]);
    }

    /**
     * Generate a video using Veo 3.1.
     * This is a long-running operation — polls until complete.
     * Based on official docs: https://ai.google.dev/gemini-api/docs/video
     *
     * @param {string} apiKey
     * @param {string} prompt - Video description
     * @param {{ model?: string, aspectRatio?: string, durationSeconds?: number, resolution?: string, generateAudio?: boolean, negativePrompt?: string }} options
     * @returns {Promise<{ videoBase64: string|null, mimeType: string }>}
     */
    async generateVideo(apiKey, prompt, options = {}) {
        const ai = this.createClient(apiKey);
        const model = options.model || 'veo-3.1-generate-preview';

        log.info(`[Google] Video generation: "${log.textForLog(prompt)}" (model: ${model})`);

        // Build the generation config. Veo 3.1 honours aspectRatio (16:9/9:16),
        // resolution (720p/1080p), durationSeconds (4/6/8), generateAudio, and
        // negativePrompt — forward each only when supplied so unset options fall
        // back to the model defaults. (GenerateVideosConfig — @google/genai)
        const videoConfig = {
            aspectRatio: options.aspectRatio || '16:9',
            numberOfVideos: 1,
        };
        if (options.durationSeconds) videoConfig.durationSeconds = options.durationSeconds;
        if (options.resolution) videoConfig.resolution = options.resolution;
        if (typeof options.generateAudio === 'boolean') videoConfig.generateAudio = options.generateAudio;
        if (options.negativePrompt) videoConfig.negativePrompt = options.negativePrompt;

        // Start the long-running operation
        let operation = await ai.models.generateVideos({
            model,
            prompt,
            config: videoConfig,
        });

        // Poll until complete (max ~10 minutes for complex videos)
        const maxPollTime = 10 * 60 * 1000;
        const pollInterval = 10000;
        const startTime = Date.now();

        while (!operation.done) {
            if (Date.now() - startTime > maxPollTime) {
                throw new Error('Video generation timed out after 10 minutes');
            }
            await new Promise(r => setTimeout(r, pollInterval));
            operation = await ai.operations.getVideosOperation({ operation });
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
            log.info(`[Google] Video polling... ${elapsed}s elapsed`);
        }

        // Download the generated video
        const generatedVideo = operation.response?.generatedVideos?.[0];
        if (!generatedVideo?.video) {
            log.error('[Google] Video generation completed but no video in response');
            return { videoBase64: null, mimeType: 'video/mp4' };
        }

        // files.download writes to a path. The caller stores the bytes itself, so the file goes
        // to a temp dir that is removed again, not into the served uploads folder.
        const fs = require('fs');
        const os = require('os');
        const path = require('path');
        const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'google-video-'));
        try {
            await ai.files.download({ file: generatedVideo.video, downloadPath: path.join(dir, 'video.mp4') });
            const videoBuffer = await fs.promises.readFile(path.join(dir, 'video.mp4'));
            log.info(`[Google] Video generated: ${(videoBuffer.length / 1024 / 1024).toFixed(1)} MB`);
            return { videoBase64: videoBuffer.toString('base64'), mimeType: 'video/mp4' };
        } finally {
            await fs.promises.rm(dir, { recursive: true, force: true });
        }
    }

    /**
     * List models via SDK.
     * baseUrl is accepted for interface compatibility but ignored.
     */
    async listModels(apiKey, _baseUrl) {
        try {
            const ai = this.createClient(apiKey);
            const result = await ai.models.list();
            /** @type {({ id: string | undefined; name: string | undefined; })[]} */
            const models = [];
            // The SDK returns a PagedIterable
            for await (const model of result) {
                // model.name is like "models/gemini-3.1-pro-preview"
                const id = model.name?.replace('models/', '') || model.name;
                models.push({
                    id,
                    name: model.displayName || id,
                });
            }
            log.info(`[Google] Found ${models.length} models`);
            return models;
        } catch (e) {
            log.error('[Google] SDK listModels failed:', /** @type {Error} */ (e).message);
            return [];
        }
    }
}

module.exports = GoogleProvider;

/**
 * @typedef {{
 *   text?: string,
 *   thought?: boolean,
 *   functionCall?: { name?: string, args?: Record<string, unknown> },
 *   functionResponse?: { name?: string, response?: unknown },
 *   inlineData?: { data?: string, mimeType?: string },
 *   fileData?: { fileUri?: string, mimeType?: string },
 *   thoughtSignature?: string,
 *   thought_signature?: string,
 *   _toolCallId?: string,
 * }} GooglePart
 * @typedef {{ role: string, parts: GooglePart[] }} GoogleContent
 * @typedef {{
 *   id?: string,
 *   name?: string,
 *   type?: string,
 *   function?: { name?: string, arguments?: string },
 *   _thought_signature?: string,
 *   _raw_content_parts?: GooglePart[],
 * }} GoogleToolCall
 * @typedef {{
 *   role?: string,
 *   content?: string | Array<{ type?: string, text?: string, image_url?: string | { url?: string, mimeType?: string } }> | null,
 *   name?: string,
 *   tool_call_id?: string,
 *   tool_calls?: GoogleToolCall[],
 * }} GoogleMessage
 * @typedef {{ type?: string, function?: { name: string, description?: string, parameters?: object } }} GoogleToolDef
 * @typedef {{
 *   model?: string,
 *   maxTokens?: number,
 *   temperature?: number,
 *   tools?: GoogleToolDef[],
 *   toolChoice?: unknown,
 *   thinkingLevel?: string,
 *   reasoningEffort?: string,
 *   reasoningSummary?: boolean,
 *   budgetTokens?: number,
 * }} GoogleOptions
 * @typedef {{
 *   maxOutputTokens?: number,
 *   temperature?: number,
 *   tools?: object[],
 *   toolConfig?: { functionCallingConfig: { mode: string } },
 *   thinkingConfig?: { includeThoughts: boolean, thinkingLevel?: string, thinkingBudget?: number },
 *   systemInstruction?: string,
 *   cachedContent?: string,
 * }} GoogleConfig
 * @typedef {{ candidates?: Array<{ content?: { parts?: GooglePart[] } }> }} GoogleResponse
 * @typedef {(type: string, data: Record<string, unknown>) => void} GoogleOnEvent
 */
