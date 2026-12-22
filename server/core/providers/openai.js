// @typecheck
/**
 * OpenAI Provider Adapter
 *
 * 100% SDK-based — uses the official `openai` package for ALL API calls.
 * No raw fetch, no manual SSE parsing.
 *
 * Supports:
 * - Responses API (the default — better prompt-cache reuse, reasoning
 *   summaries, and the only endpoint that carries tool calls on gpt-6)
 * - Chat Completions API (explicit opt-out, and the Azure subclass's fallback)
 * - Streaming via SDK typed events
 * - Tool calling, including strict schemas and parallel calls
 * - Native structured outputs (json_schema)
 * - Model listing
 *
 * Per-model facts (effort vocabularies, temperature support, context windows,
 * prompt-cache parameters) come from ./openaiModels.js — see the note at the
 * top of that file for why they are data rather than regexes.
 */

const BaseProvider = require('./base');
const { stripInternalFields, coerceWireContent, wellFormed, wellFormedContent, normalizeToolArguments } = require("../../utils/messageUtils");
const { inlineInternalImages } = require('../documents/imageInline');
const { toResponsesPart, toCompletionsContent, chainedTail } = require('./openaiContent');
const { describeOpenAIModel } = require('./openaiModels');
const { openAIBaseUrl, isEuResidencyUrl, applyServiceTier, listModelsWithServiceTiers } = require('./openaiServiceTiers.mts');
const {
    clampEffort,
    buildReasoningParams,
    supportsVerbosity,
    supportsTemperature,
    supportsParallelToolCalls,
    requiresResponsesApi,
    cacheTtlParams,
    mapToolChoice,
    mapResponsesToolChoice,
    qualifiesForStrict,
} = require('./openaiModelCaps');
const log = require('../../telemetry/log');
const { normalizeUsage } = require('./usageNormalizer');
const { newResponsesStreamState, handleResponsesEvent, finishResponsesStream } = require('./openaiResponsesStream.mts');
const { outputTokenCap } = require('./openaiOutputBudget.mts');
const {
    hasDocumentedBreakpointModel, isManagedOpenAIEndpoint, studioCacheOptions, studioPrefixRoute,
    applyStudioCacheBreakpoint, studioCacheChat, studioCacheStream,
} = require('./openaiCacheBreakpoint.mts');
const {
    responsesStoreFromEnv, safetyIdentifierFor, replaysReasoning, responsesTools, structuredOutputFormat,
} = require('./openaiRequestParts.mts');

const { ASTRA, hasVideo, applyHostedTools, sdkOptions, captureItems, hasReplay, replayOutput } = require('./openaiAstra.mts');

class OpenAIProvider extends BaseProvider {
    constructor() {
        super('openai');
        // Stateless by default, like Azure: no 30-day copy at OpenAI (see
        // responsesStoreFromEnv). Azure sets this to false whatever the switch says.
        this.responsesStore = responsesStoreFromEnv();
        /** Models whose managed endpoint rejected the optional Studio cache hint. */
        this._noStudioCachePrefixRoutes = new Set();
    }

    // ─── SDK Client ──────────────────────────────────────────────

    /**
     * @param {string} apiKey
     * @param {{ baseUrl?: string, euResidency?: boolean }} [options] `baseUrl`: custom endpoint. Used
     *   for proxies and for EU regional processing (https://eu.api.openai.com/v1). Ignoring it would
     *   silently send EU-configured traffic to the US endpoint; `euResidency`: force the EU endpoint
     *   even when the provider record still carries the default URL
     */
    createClient(apiKey, options = {}) {
        // The CJS build exports the class itself; the .d.ts only declares it as `default`.
        const OpenAI = /** @type {typeof import('openai').default} */ (/** @type {unknown} */ (require('openai')));
        // openai-node v5+ uses the platform's native fetch (undici on Node 18+),
        // which terminates SSE streams cleanly — no node-fetch v2
        // ERR_STREAM_PREMATURE_CLOSE workaround needed.
        const baseURL = openAIBaseUrl(options.baseUrl, options.euResidency);
        if (isEuResidencyUrl(baseURL)) {
            log.info(`[${this.name}] EU regional processing — inference stays in the EU`);
        }
        return new OpenAI({ apiKey, baseURL });
    }

    // ─── Model Helpers ───────────────────────────────────────────

    isRestrictedModel(modelId) {
        return !supportsTemperature(modelId);
    }

    supportsReasoning(modelId) {
        return describeOpenAIModel(modelId).reasoning;
    }

    supportsVision(modelId) {
        return describeOpenAIModel(modelId).vision;
    }

    /**
     * Native PDF input: a `document` part goes out as a Responses `input_file`
     * (openaiContent.js), and the model gets the extracted text plus an image
     * of every page, so it needs vision. Only on the Responses API: an Azure
     * deployment that fell back to Chat Completions (`_completionsOnly`) is
     * answered no, because Azure documents PDF input for Responses only.
     * `this.` calls, so Azure's deployment → model mapping applies.
     */
    supportsDocuments(modelId) {
        return !!this.supportsVision(modelId) && !!this.shouldUseResponsesApi(modelId);
    }

    supportsStructuredOutput(modelId, schema) {
        // No schema to check: the caller only wants to know whether the
        // parameter exists at all, and it does.
        if (schema === undefined) return true;
        return qualifiesForStrict(schema);
    }

    /**
     * The Responses API is OpenAI's recommended default and reuses the prompt
     * cache far better than Chat Completions on multi-turn conversations, so it
     * is what we send unless a caller explicitly opts out. gpt-6 additionally
     * REFUSES tool calls on Chat Completions, so for that model this is not a
     * preference but a requirement — `requiresResponsesApi` overrides an opt-out.
     */
    shouldUseResponsesApi(model, options = {}, messages = []) {
        if (options.reasoningEffort === 'persistent' || hasVideo(messages)) return true;
        if (!options.useChatCompletions || requiresResponsesApi(model, options)) return true;
        // Responses file IDs and audio data URLs cannot be sent as Chat parts.
        return describeOpenAIModel(model).audio && messages.some(m =>
            m.role === 'user' && Array.isArray(m.content) && m.content.some(part => part?.type === 'input_audio'));
    }

    /**
     * Attach cache-routing + abuse-monitoring hints to a request.
     * `prompt_cache_key` is the dedicated cache-routing hint. The person
     * behind the request goes as `safety_identifier` (OpenAI's replacement
     * for the deprecated `user`), as a keyed hash of the user id so OpenAI
     * never holds a stable internal id. The TTL parameter differs per model
     * generation — see cacheTtlParams. Shared across Chat Completions and
     * Responses, OpenAI and Azure.
     */
    _applyCacheHints(params, options = {}, model = null) {
        if (options.promptCacheKey) params.prompt_cache_key = String(options.promptCacheKey);
        if (options.userId && this.supportsSafetyIdentifier()) {
            const id = safetyIdentifierFor(options.userId);
            if (id) params.safety_identifier = id;
        }
        if (model && !options.studioProxy && this.supportsPromptCacheTtl()) {
            Object.assign(params, cacheTtlParams(model, options));
        }
    }

    /**
     * Does this endpoint take `safety_identifier`? OpenAI does, on both APIs.
     * Azure turns it off: older deployments answer an unknown parameter with
     * a 400 that fails the whole request.
     */
    supportsSafetyIdentifier() {
        return true;
    }

    /**
     * Does this endpoint accept the prompt-cache TTL parameters?
     *
     * True on OpenAI proper. Azure exposes a narrower, version-pinned surface
     * and answers an unknown parameter with a 400 that fails the whole request,
     * so the subclass turns this off — it sent neither parameter before, and
     * caching still works there without them.
     */
    supportsPromptCacheTtl() {
        return true;
    }

    /** A Studio opt-in is accepted only on an official endpoint and catalogued model. */
    _supportsStudioCachePrefix(model, baseUrl, options = {}) {
        return hasDocumentedBreakpointModel(model)
            && isManagedOpenAIEndpoint(baseUrl, !!options.euResidency);
    }

    /**
     * The tools in the Responses API's flat shape, each with an explicit
     * `strict` (see responsesTools), plus tool choice and parallel calls.
     */
    _applyResponsesToolParams(params, options, effort) {
        if (!options.tools || options.tools.length === 0) return;
        params.tools = responsesTools(options.tools);

        // Responses spells a forced function flat (`{type:'function', name}`),
        // not wrapped the way Chat Completions does — see mapResponsesToolChoice.
        const tc = mapResponsesToolChoice(options.toolChoice);
        if (tc) params.tool_choice = tc;
        if (!supportsParallelToolCalls(effort)) params.parallel_tool_calls = false;
    }

    /**
     * Normalise a usage object into the shape the rest of the platform records
     * (usageStore, modelCosts, the dashboards). Both APIs and both the
     * streaming and non-streaming paths go through here — normalising in
     * four places, with the non-streaming ones not doing it, is why
     * several call sites read `usage.prompt_tokens_details?.cached_tokens ||
     * usage.cached_tokens` defensively.
     */
    _normalizeUsage(usage, meta) {
        // `meta.service_tier` is the response's own `service_tier` (the tier
        // OpenAI actually billed: default/flex/priority/...); it lives on the
        // response, not in the usage block.
        return normalizeUsage('openai', usage, meta);
    }

    _logUsage(usage, label) {
        if (!usage) return;
        if (usage.cached_tokens > 0) {
            log.info(`[${this.name}] ⚡ ${label} cache hit: ${usage.cached_tokens} cached tokens`);
        }
        if (usage.reasoning_tokens > 0) {
            log.info(`[${this.name}] 🧠 ${label} reasoning: ${usage.reasoning_tokens} tokens (of ${usage.completion_tokens} output)`);
        }
    }

    // ─── Responses API input normalization ────────────────────────

    /**
     * @param {OpenAIMessage[]} messages
     * @param {{ replayModel?: string, allowAudio?: boolean }} [options] `replayModel`: the model
     *   this request goes to; encrypted reasoning written by another one is left out
     */
    toResponsesInput(messages, options = {}) {
        const result = [];
        // Remap call_* IDs to fc_* IDs (Responses API requires fc_ prefix)
        const idMap = {};
        const remapId = (id) => {
            if (!id) return id;
            if (id.startsWith('fc_')) return id;
            if (!idMap[id]) {
                idMap[id] = 'fc_' + id.replace(/^call_/, '');
            }
            return idMap[id];
        };

        for (let i = 0; i < messages.length; i++) {
            const m = messages[i];

            const replay = m.role === 'assistant' && replayOutput(m, options.replayModel);
            if (replay) {
                for (const item of replay) {
                    if (item.type === 'function_call' && item.call_id) idMap[item.call_id] = item.call_id;
                    result.push(item);
                }
                continue;
            }

            // Tool result messages → function_call_output items
            if (m.role === 'tool') {
                result.push({
                    type: 'function_call_output',
                    call_id: remapId(m.tool_call_id),
                    output: wellFormed(typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '')),
                });
                continue;
            }

            // Responses API uses 'developer' role instead of 'system'
            const role = m.role === 'system' ? 'developer' : m.role;

            // Convert content to Responses API format. A plain object here (an
            // old history row revived by JSON.parse) would otherwise reach the
            // wire as-is and 400 every later turn; direct chat never runs
            // sanitizeMessages, so this is its only guard.
            let content = coerceWireContent(m.content, m.role);

            // Handle null/undefined content (e.g. assistant messages with only tool calls)
            if (content === null || content === undefined) {
                content = '';
            }
            content = wellFormedContent(content);

            if (Array.isArray(content)) {
                // Every part is rebuilt for the Responses API (see openaiContent.js):
                // a part forwarded as-is 400s the whole turn.
                content = content.map(part => toResponsesPart(part, role, options.allowAudio, options.replayModel === ASTRA)).filter(Boolean);
                if (content.length === 0) content = '';
            } else if (typeof content === 'string' && role === 'user') {
                content = [{ type: 'input_text', text: content }];
            }

            result.push({ role, content });

            // Replay the model's own reasoning items before the tool calls they
            // led to. With server-side storage OpenAI does this for us via
            // previous_response_id, but in stateless mode (the default on
            // OpenAI and Azure, and any zero-retention deployment) the
            // reasoning context is simply lost between rounds unless we send it
            // back — the same problem, and the same fix, as replaying Claude's
            // thinking blocks. The tool loops attach them for the turn only
            // (reasoningReplay.mts); sent exactly as received (replaysReasoning).
            if (replaysReasoning(m, options.replayModel)) {
                for (const ri of m.reasoningItems) {
                    if (ri?.encrypted_content) result.push(ri);
                }
            }

            // If assistant message had tool_calls, emit function_call items after it
            if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
                for (const tc of m.tool_calls) {
                    const mappedId = remapId(tc.id);
                    result.push({
                        type: 'function_call',
                        id: mappedId,
                        call_id: mappedId,
                        name: tc.function?.name || tc.name,
                        arguments: normalizeToolArguments(tc.function?.arguments || tc.input),
                    });
                }
            }
        }
        return result;
    }

    /**
     * The model id encrypted reasoning is tagged with, and checked against on
     * replay: the catalog id, so an alias or a dated pin matches its model.
     * Azure resolves its deployment name first.
     * @param {string} model
     */
    _replayModelKey(model) {
        return describeOpenAIModel(model).id || model;
    }

    /** Shared Responses request body for both the streaming and non-streaming paths. */
    _buildResponsesParams(model, messages, options = {}) {
        // A private page shared for one question must not join a stored response chain.
        const params = { model, store: this.responsesStore && options.store !== false };
        const caps = describeOpenAIModel(model);
        const persistent = options.reasoningEffort === 'persistent';
        const video = hasVideo(messages);
        if ((persistent || video) && (caps.id !== ASTRA || this.name !== 'openai')) {
            throw new Error('Persistent reasoning and hosted video require OpenAI GPT-6.3 Astra.');
        }
        const allowAudio = caps.audio && caps.cat !== 'Audio';

        // Chain from a prior response only when storage is enabled (chaining
        // requires server-side state). Azure runs store:false → always full history.
        if (!persistent && !video && params.store && options.previousResponseId) {
            params.previous_response_id = options.previousResponseId;
            // Send everything from the last user message onward — the new turn
            // AND any tool results that followed it. Sending only the user
            // message drops the tool output the model is waiting for.
            const newMessages = chainedTail(messages);
            params.input = this.toResponsesInput(newMessages, { allowAudio });
        } else {
            // `model` is already the capability model here (Azure maps before calling in).
            params.input = this.toResponsesInput(messages, { replayModel: caps.id || model, allowAudio });
        }

        // Note: the Responses API takes no temperature on reasoning models, and
        // the current generation refuses it outright — see openaiModels.js.
        if (options.temperature !== undefined && supportsTemperature(model)) {
            params.temperature = options.temperature;
        }

        const reasoning = buildReasoningParams(model, options);
        if (reasoning) params.reasoning = reasoning;
        const effort = persistent ? 'max' : reasoning?.effort || null;
        // The cap covers reasoning AND answer: see openaiOutputBudget.mts.
        if (options.maxTokens !== undefined) params.max_output_tokens = this._outputCap(model, options.maxTokens, effort);

        const text = {};
        if (options.verbosity && supportsVerbosity(model)) text.verbosity = options.verbosity;
        const format = structuredOutputFormat(options);
        if (format) text.format = format;
        if (Object.keys(text).length) params.text = text;

        this._applyResponsesToolParams(params, options, effort);
        this._applyCacheHints(params, options, model);
        if (options.extraBody) Object.assign(params, options.extraBody);
        applyServiceTier(params, model, options, this.name, 'responses');
        applyHostedTools(params, persistent, video);
        applyStudioCacheBreakpoint(params, options, 'responses');
        return params;
    }

    /** Shared Chat Completions request body. */
    _buildCompletionsParams(model, messages, options = {}) {
        // messages go to the SDK verbatim, so the internal companion fields the
        // chat runtimes carry (thinking parts, attachment sidecars, …) have to
        // come off here — OpenAI rejects unknown message properties.
        const params = {
            model,
            messages: stripInternalFields(messages).map(m => {
                const content = toCompletionsContent(m.content, m.role);
                return content === m.content ? m : { ...m, content };
            }),
        };

        if (options.temperature !== undefined && !this.isRestrictedModel(model)) {
            params.temperature = options.temperature;
        }
        if (options.tools && options.tools.length > 0) {
            params.tools = options.tools;
            params.tool_choice = mapToolChoice(options.toolChoice) || 'auto';
        }
        const effort = clampEffort(model, options.reasoningEffort);
        if (effort && effort !== 'none' && this.supportsReasoning(model)) {
            params.reasoning_effort = effort;
        }
        if (options.maxTokens !== undefined) {
            // No effort sent still means the model reasons at its own default.
            const effective = this.supportsReasoning(model)
                ? (effort || describeOpenAIModel(model).defaultEffort || 'medium')
                : null;
            params.max_completion_tokens = this._outputCap(model, options.maxTokens, effective);
        }
        // GPT-5 output-length control (low/medium/high). Only sent for models
        // that support it so gpt-4o/o-series requests stay untouched.
        if (options.verbosity && supportsVerbosity(model)) params.verbosity = options.verbosity;

        const format = structuredOutputFormat(options);
        if (format) {
            params.response_format = format.type === 'json_schema'
                ? { type: 'json_schema', json_schema: { name: format.name, schema: format.schema, strict: format.strict } }
                : format;
        }

        this._applyCacheHints(params, options, model);
        if (options.extraBody) Object.assign(params, options.extraBody);
        applyServiceTier(params, model, options, this.name, 'completions');
        applyStudioCacheBreakpoint(params, options, 'completions');
        return params;
    }

    /**
     * `maxTokens` read as the answer budget: the floor of 16 the API demands,
     * plus reasoning headroom when `effort` is in effect, bounded by the
     * model's output ceiling (openaiOutputBudget.mts). `model` is the
     * capability model (on Azure the mapped one, not the deployment name).
     * @param {string} model @param {number} maxTokens @param {string | null} effort
     */
    _outputCap(model, maxTokens, effort) {
        const cap = outputTokenCap({ maxTokens, effort, modelMaxOutput: describeOpenAIModel(model).maxOutput });
        if (cap !== maxTokens) log.debug(`[${this.name}] output cap ${maxTokens} -> ${cap} (effort ${effort || 'none'}, ${model})`);
        return cap;
    }

    // ─── High-Level API (all SDK) ────────────────────────────────

    /**
     * Images we host ourselves are referenced by a short-lived signed URL on our
     * own origin. OpenAI and Azure cannot fetch that (self-hosted installs are
     * not reachable, and a fresh signature every turn busts the prompt cache),
     * so the bytes go inline — the same step the Claude, Gemini and Mistral
     * adapters take. External URLs a user pasted are left for the provider.
     */
    async _prepareMessages(messages) {
        return inlineInternalImages(messages);
    }

    /**
     * Non-streaming chat via SDK.
     * Responses API by default; Chat Completions on explicit opt-out.
     */
    async chat(apiKey, baseUrl, model, messages, options = {}) {
        const route = studioPrefixRoute(model, baseUrl, options.euResidency);
        options = studioCacheOptions({ ...options, baseUrl }, !this._noStudioCachePrefixRoutes.has(route) && this._supportsStudioCachePrefix(model, baseUrl, options), baseUrl, this.name);
        const client = this.createClient(apiKey, { ...options, baseUrl });
        messages = await this._prepareMessages(messages);

        return studioCacheChat(options, requestOptions => this.shouldUseResponsesApi(model, requestOptions, messages)
            ? this._chatResponses(client, model, messages, requestOptions)
            : this._chatCompletions(client, model, messages, requestOptions), () => {
            this._noStudioCachePrefixRoutes.add(route);
            log.warn(`[${this.name}] Model '${model}' rejected the optional Studio cache breakpoint — retrying without it`);
        });
    }

    async _chatCompletions(client, model, messages, options = {}) {
        const params = this._buildCompletionsParams(model, messages, options);

        log.info(`[${this.name}] SDK chat (completions) for model:`, model);
        const response = await client.chat.completions.create(params, options.signal ? { signal: options.signal } : undefined);

        const message = response.choices?.[0]?.message;
        const usage = this._normalizeUsage(response.usage, { service_tier: response.service_tier });
        this._logUsage(usage, 'Completions');
        // A refusal carries no content, so returning null reads downstream as
        // "the model had nothing to say" rather than "the model declined" —
        // same reasoning as Claude's refusal placeholder (claude.js chat()).
        const content = message?.content || message?.refusal || null;
        return {
            content,
            toolCalls: message?.tool_calls || null,
            stopReason: response.choices?.[0]?.finish_reason || null,
            usage,
            raw: response,
        };
    }

    async _chatResponses(client, model, messages, options = {}) {
        const params = this._buildResponsesParams(model, messages, options);

        log.info(`[${this.name}] SDK chat (responses, store=${params.store}) for model:`, model);
        const response = await client.responses.create(params, sdkOptions(options));

        // The Responses API reports failure OUT of band: a 200 response whose
        // `status` is 'failed' or 'incomplete', with empty/partial output.
        // Returning that as content:null reads downstream as "the model had
        // nothing to say" and the conversation silently stops — throw instead,
        // so callers' normal error handling surfaces what actually happened.
        if (response.status === 'failed') {
            throw new Error(`OpenAI response failed: ${response.error?.message || 'unknown error'}`);
        }

        // Extract any function_call items from the Responses output and map them
        // to the OpenAI Chat Completions tool_calls shape callers expect.
        const output = response.output || [];
        const toolCalls = output
            .filter(item => item?.type === 'function_call')
            .map(item => ({
                id: item.call_id || item.id,
                type: 'function',
                function: { name: item.name, arguments: item.arguments || '{}' },
            }));

        const incompleteReason = response.status === 'incomplete'
            ? (response.incomplete_details?.reason || 'incomplete')
            : null;
        if (incompleteReason && !response.output_text && toolCalls.length === 0) {
            // Nothing usable came back — most often reasoning tokens ate the
            // whole max_output_tokens budget on a reasoning-tier model.
            const err = /** @type {Error & { stopReason?: string }} */ (new Error(`OpenAI response incomplete (${incompleteReason}): the model produced no output`));
            err.stopReason = incompleteReason;
            throw err;
        }
        if (incompleteReason) {
            log.warn(`[${this.name}] Responses incomplete (${incompleteReason}) — returning partial output`);
        }

        // Encrypted reasoning blocks, for stateless replay on the next round.
        const reasoningItems = captureItems(output, !!params.include?.includes('reasoning.encrypted_content'));

        const usage = this._normalizeUsage(response.usage, { service_tier: response.service_tier });
        this._logUsage(usage, 'Responses');
        return {
            content: response.output_text || null,
            toolCalls: toolCalls.length ? toolCalls : null,
            stopReason: incompleteReason || null,
            usage,
            reasoningItems: hasReplay(reasoningItems) ? reasoningItems : null,
            reasoningModel: hasReplay(reasoningItems) ? this._replayModelKey(model) : null,
            responseId: params.store ? (response.id || null) : null, // chaining only when stored
            raw: response,
        };
    }

    /**
     * Streaming chat via SDK.
     * Responses API by default; Chat Completions on explicit opt-out.
     */
    async stream(apiKey, baseUrl, model, messages, options = {}, onEvent) {
        const route = studioPrefixRoute(model, baseUrl, options.euResidency);
        options = studioCacheOptions({ ...options, baseUrl }, !this._noStudioCachePrefixRoutes.has(route) && this._supportsStudioCachePrefix(model, baseUrl, options), baseUrl, this.name);
        const client = this.createClient(apiKey, { ...options, baseUrl });
        messages = await this._prepareMessages(messages);

        return studioCacheStream(options, (requestOptions, eventHandler) => this.shouldUseResponsesApi(model, requestOptions, messages)
            ? this._streamResponses(client, model, messages, requestOptions, eventHandler)
            : this._streamCompletions(client, model, messages, requestOptions, eventHandler), () => {
            this._noStudioCachePrefixRoutes.add(route);
            log.warn(`[${this.name}] Model '${model}' rejected the optional Studio cache breakpoint — retrying stream without it`);
        }, onEvent);
    }

    async _streamCompletions(client, model, messages, options, onEvent) {
        const params = this._buildCompletionsParams(model, messages, options);
        params.stream = true;
        params.stream_options = { include_usage: true };

        log.info(`[${this.name}] SDK streaming (completions) for model:`, model);
        const stream = await client.chat.completions.create(params);

        // Tool calls accumulate across chunks. The flush emits and drains, so the
        // finish-reason flush and the end-of-stream one never deliver a call twice.
        const toolCallAccumulator = {};
        const flushToolCalls = () => {
            for (const tc of Object.values(toolCallAccumulator)) this._emitToolCall(tc, onEvent);
            for (const key of Object.keys(toolCallAccumulator)) delete toolCallAccumulator[key];
        };
        /** @type {Record<string, any> | null} */
        let streamUsage = null;
        let streamFinishReason = null;
        let serviceTier;

        for await (const chunk of stream) {
            serviceTier = chunk.service_tier ?? serviceTier;
            // Capture usage from final chunk
            if (chunk.usage) {
                streamUsage = this._normalizeUsage(chunk.usage, { service_tier: serviceTier });
                this._logUsage(streamUsage, 'Completions');
            }
            const delta = chunk.choices?.[0]?.delta;
            if (delta?.content) {
                onEvent('text', { text: delta.content });
            }
            // Accumulate tool call deltas
            if (delta?.tool_calls) {
                for (const tc of delta.tool_calls) {
                    const idx = tc.index;
                    if (!toolCallAccumulator[idx]) {
                        toolCallAccumulator[idx] = {
                            id: tc.id || '',
                            name: tc.function?.name || '',
                            arguments: '',
                        };
                    }
                    if (tc.id) toolCallAccumulator[idx].id = tc.id;
                    if (tc.function?.name) toolCallAccumulator[idx].name = tc.function.name;
                    if (tc.function?.arguments) {
                        toolCallAccumulator[idx].arguments += tc.function.arguments;
                        // Surface in-progress args so callers can live-stream a tool
                        // arg (e.g. notebook_write content) as it generates. Ignored
                        // by consumers that don't handle it.
                        const _acc = toolCallAccumulator[idx];
                        if (_acc.name) onEvent('tool_args_delta', { name: _acc.name, partial: _acc.arguments });
                    }
                }
            }
            const finishReason = chunk.choices?.[0]?.finish_reason;
            if (finishReason) streamFinishReason = finishReason;
            if (finishReason === 'tool_calls' || finishReason === 'stop') flushToolCalls();
        }
        // A compatible gateway may end the stream with no finish reason, or another one.
        flushToolCalls();

        if (streamFinishReason) {
            streamUsage = streamUsage || {};
            streamUsage.stop_reason = streamFinishReason;
        }
        onEvent('done', streamUsage || {});
    }

    /**
     * Emit one accumulated tool call, or drop it.
     *
     * Skip nameless tool calls (a malformed/garbled stream from a low-quality
     * model). Also DROP — rather than emit input:{} for — a call whose
     * accumulated arguments aren't valid JSON: a poisoned tool call gets echoed
     * back to the provider next round and can trigger an upstream 400 / spin
     * loop (BFSF-143). Emitting {} is worse than dropping, because a tool
     * invoked with no arguments still DOES something.
     */
    _emitToolCall(tc, onEvent) {
        if (!tc.name || !String(tc.name).trim()) {
            log.warn(`[${this.name}] Dropping nameless streamed tool call`);
            return;
        }
        let input;
        try {
            input = JSON.parse(tc.arguments || '{}');
        } catch (e) {
            log.warn(`[${this.name}] Dropping tool_use ${tc.name}: invalid JSON args (${e.message})`);
            return;
        }
        onEvent('tool_use', { id: tc.id, name: tc.name, input });
        log.info(`[${this.name}] Stream tool_use: ${tc.name}`);
    }

    async _streamResponses(client, model, messages, options, onEvent) {
        const params = this._buildResponsesParams(model, messages, options);
        params.stream = true;

        if (params.previous_response_id) {
            log.info(`[${this.name}] Streaming with previous_response_id:`, params.previous_response_id);
        }
        log.info(`[${this.name}] SDK streaming (responses, store=${params.store}) for model:`, model, 'reasoning:', JSON.stringify(params.reasoning || null));
        const stream = await client.responses.create(params, sdkOptions(options));

        const state = newResponsesStreamState(this, onEvent);
        state.fullReplay = !!params.include?.includes('reasoning.encrypted_content');
        state.reasoningModel = this._replayModelKey(model);
        for await (const event of stream) handleResponsesEvent(state, event);
        finishResponsesStream(state);
    }

    /** List models via SDK. */
    async listModels(apiKey, baseUrl, options = {}) {
        try {
            const effectiveUrl = openAIBaseUrl(baseUrl, options.euResidency);
            return await listModelsWithServiceTiers(await this.createClient(apiKey, { baseUrl: effectiveUrl }).models.list(), effectiveUrl);
        } catch (e) {
            log.error(`[${this.name}] SDK listModels failed:`, e.message);
            return [];
        }
    }
}

module.exports = OpenAIProvider;

/**
 * @typedef {import('../../utils/messageUtils').WireMessage} WireMessage
 * @typedef {import('./openaiContent').ContentPart} ContentPart
 * @typedef {string | ContentPart[] | null | undefined} OpenAIWireContent
 * @typedef {Parameters<typeof qualifiesForStrict>[0]} OpenAISchema
 * @typedef {Parameters<typeof normalizeUsage>[1]} OpenAIRawUsage
 * @typedef {Parameters<typeof normalizeUsage>[2]} OpenAIUsageMeta
 * @typedef {{ id?: string, name?: string, input?: unknown, function?: { name?: string, arguments?: string } }} OpenAIToolCall
 * @typedef {{ role?: string, content?: unknown, tool_call_id?: string, tool_calls?: OpenAIToolCall[], reasoningItems?: Array<{ encrypted_content?: string }> }} OpenAIMessage
 * @typedef {{
 *   type?: string, name?: string, description?: unknown, parameters?: OpenAISchema, strict?: boolean,
 *   function?: { name?: string, description?: unknown, parameters?: OpenAISchema, strict?: boolean },
 * }} OpenAIToolDef
 * @typedef {{
 *   type?: string, name?: string, strict?: boolean, schema?: OpenAISchema, properties?: Record<string, OpenAISchema>,
 *   json_schema?: { name?: string, schema?: OpenAISchema, strict?: boolean },
 * }} OpenAIResponseFormat
 * @typedef {{
 *   baseUrl?: string,
 *   euResidency?: boolean,
 *   useChatCompletions?: boolean,
 *   promptCacheKey?: unknown,
 *   promptCacheRetention?: string,
 *   userId?: unknown,
 *   tools?: OpenAIToolDef[],
 *   toolChoice?: string | { type?: string, function?: { name?: string }, name?: string },
 *   responseFormat?: OpenAIResponseFormat,
 *   responseSchema?: OpenAIResponseFormat,
 *   previousResponseId?: string,
 *   maxTokens?: number,
 *   temperature?: number,
 *   verbosity?: string,
 *   reasoningEffort?: string,
 *   reasoningSummary?: string,
 *   serviceTier?: string,
 *   extraBody?: Record<string, unknown>,
 * }} OpenAIOptions
 * @typedef {{
 *   model: string,
 *   store: boolean,
 *   service_tier?: string,
 *   previous_response_id?: string,
 *   input?: object[],
 *   max_output_tokens?: number,
 *   temperature?: number,
 *   reasoning?: ReturnType<typeof buildReasoningParams>,
 *   text?: { verbosity?: string, format?: object },
 *   tools?: object[],
 *   tool_choice?: unknown,
 *   parallel_tool_calls?: boolean,
 *   prompt_cache_key?: string,
 *   safety_identifier?: string,
 *   stream?: boolean,
 *   include?: string[],
 * }} OpenAIResponsesParams
 * @typedef {{
 *   model: string,
 *   messages: WireMessage[],
 *   service_tier?: string,
 *   max_completion_tokens?: number,
 *   temperature?: number,
 *   tools?: OpenAIToolDef[],
 *   tool_choice?: unknown,
 *   reasoning_effort?: string,
 *   verbosity?: string,
 *   response_format?: object,
 *   prompt_cache_key?: string,
 *   safety_identifier?: string,
 *   stream?: boolean,
 *   stream_options?: { include_usage: boolean },
 * }} OpenAICompletionsParams
 * @typedef {{
 *   choices?: Array<{
 *     message?: { content?: string | null, refusal?: string | null, tool_calls?: object[] },
 *     finish_reason?: string,
 *   }>,
 *   usage?: OpenAIRawUsage,
 *   service_tier?: string,
 * }} OpenAICompletion
 * @typedef {{
 *   choices?: Array<{
 *     delta?: { content?: string | null, tool_calls?: Array<{ index: number, id?: string, function?: { name?: string, arguments?: string } }> },
 *     finish_reason?: string | null,
 *   }>,
 *   usage?: OpenAIRawUsage,
 *   service_tier?: string,
 * }} OpenAIChunk
 * @typedef {{ type?: string, id?: string, call_id?: string, name?: string, arguments?: string, encrypted_content?: string }} OpenAIOutputItem
 * @typedef {{
 *   id?: string,
 *   status?: string,
 *   error?: { message?: string },
 *   output?: OpenAIOutputItem[],
 *   output_text?: string,
 *   incomplete_details?: { reason?: string },
 *   usage?: OpenAIRawUsage,
 *   service_tier?: string,
 * }} OpenAIResponse
 * @typedef {{
 *   type?: string,
 *   delta?: string,
 *   summary_index?: number,
 *   output_index?: number,
 *   item_id?: string,
 *   item?: OpenAIOutputItem,
 *   arguments?: string,
 *   response?: OpenAIResponse,
 *   error?: { message?: string },
 *   message?: string,
 * }} OpenAIStreamEvent
 * @typedef {{ id?: string, name?: string, arguments?: string }} OpenAIStreamedCall
 * @typedef {(type: string, data: Record<string, unknown>) => void} OpenAIOnEvent
 * @typedef {ReturnType<OpenAIProvider['createClient']>} OpenAIClient
 */
