// @typecheck
/**
 * Claude adapter: building the SDK request params.
 *
 * Thinking config (adaptive / budget, effort, display), message
 * normalisation call, tool choice (forced and its `auto` fallback) and
 * structured output; the context-management edits and beta headers are in
 * ./contextEdits.mts. The functions
 * take the provider instance so subclass / instance overrides of its
 * capability methods keep applying. Split out of core/providers/claude.js,
 * whose methods delegate here.
 */

const { describeClaudeModel, resolveEffort } = require("../claudeModels");
const { layoutSystemMessages, placeLateSystem } = require("./lateSystem.mts");
const { envInt } = require('../../../utils/envNumber.mts');
const {
    CONTEXT_EDITING_BETA, THINKING_BINDING_BETA, CONTEXT_EDITING_DISABLED, KEEP_THINKING_TURNS,
    contextManagementFor, requestOptionsFor,
} = require('./contextEdits.mts');

// The cap of a call that names none (one-shot utility calls; chat tiers pass
// their own). Below the non-streaming SDK guard's ~21K, with room for a JSON
// answer or a translation that 8192 cut off.
const DEFAULT_MAX_TOKENS = 16384;

// Thinking counts toward max_tokens, and max_tokens itself costs nothing (only
// generated tokens are billed, and the output rate limit counts generated
// tokens as well). So with thinking on, a caller's small value (a tier's 4096,
// an admin's model setting) is raised: to 16384 on a non-streamed call (the
// SDK estimates a time-out from max_tokens there) and to
// CLAUDE_THINKING_MIN_MAX_TOKENS on a streamed one. Effort, not max_tokens,
// is the control for how much a turn may think. 0 = no streamed floor beyond
// the 16384. Never above the model's own output cap.
const NON_STREAM_THINKING_MIN_MAX_TOKENS = 16384;
const STREAM_THINKING_MIN_MAX_TOKENS = envInt('CLAUDE_THINKING_MIN_MAX_TOKENS', 32768, { min: 0 });

/**
 * Whether the API returns the reasoning TEXT alongside each thinking block.
 *
 * This is not cosmetic and it is not the same switch as "is thinking on".
 * `display` defaults to `'omitted'` on Claude Opus 5, Sonnet 5, Opus 4.8/4.7
 * and Fable/Mythos 5 — a silent change from Opus 4.6 / Sonnet 4.6, where the
 * default was `'summarized'`. With `'omitted'` the model still thinks, is still
 * billed for it, and still returns a signed thinking block — but the `thinking`
 * field is an empty string and NO `thinking_delta` events are streamed. The
 * product's reasoning panel then has nothing to render and hides itself, which
 * looks exactly like "thinking is broken".
 *
 * So the default here is `'summarized'`: this app shows reasoning to the user.
 * `'omitted'` is the right choice for a deployment that never surfaces it —
 * it trims time-to-first-text-token — but it saves no money.
 *
 * CLAUDE_THINKING_DISPLAY=summarized | omitted
 */
const THINKING_DISPLAY = (() => {
    const raw = String(process.env.CLAUDE_THINKING_DISPLAY || '').trim().toLowerCase();
    return raw === 'omitted' ? 'omitted' : 'summarized';
})();


/**
 * The instruction that stands in for a forced `tool_choice` on the models that
 * refuse one (see supportsForcedToolChoice). `auto` does not guarantee a call,
 * so the prompt has to say that the tool IS the answer — the documented
 * replacement for `{type:'tool'}` / `{type:'any'}`.
 */
function forcedToolInstruction(toolName) {
    return toolName
        ? `Respond by calling the \`${toolName}\` tool exactly once, with arguments that follow its input schema. Do not answer in plain text.`
        : 'Respond by calling one of the provided tools, with arguments that follow its input schema. Do not answer in plain text.';
}

// Claude structured outputs reject numeric and length constraints
// ("For 'number' type, properties maximum, minimum are not supported", "For
// 'array' type, property 'maxItems' is not supported"; minItems only as 0 or 1),
// so they are dropped from the schema we send. Callers validate ranges themselves.
const UNSUPPORTED_SCHEMA_KEYWORDS = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'maxItems']);
function stripUnsupportedSchemaKeywords(node) {
    if (Array.isArray(node)) return node.map(stripUnsupportedSchemaKeywords);
    if (!node || typeof node !== 'object') return node;
    const out = {};
    for (const [k, v] of Object.entries(node)) {
        if (UNSUPPORTED_SCHEMA_KEYWORDS.has(k) && (typeof v === 'number')) continue;
        if (k === 'minItems' && typeof v === 'number' && v > 1) continue;
        out[k] = stripUnsupportedSchemaKeywords(v);
    }
    return out;
}

/** @typedef {{ thinking: { type: string, budget_tokens?: number, display?: string, block_binding?: { prefix_mismatch_behavior: string } }, effort?: string }} ThinkingConfig */
/** @type {ThinkingConfig} */
const THINKING_DISABLED = Object.freeze({ thinking: Object.freeze({ type: 'disabled' }) });

/**
 * The lowest-cost config for "no thinking", per model (catalog `thinkingOff`).
 *
 *   omit           leave `thinking` out (Sonnet 5, Opus 4.x, Haiku 4.5)
 *   disabled       `{type:'disabled'}`: the API thinks when it is omitted
 *                  (Opus 5, Haiku 5.5)
 *   between_tools  Sonnet 5.5, where `disabled` is a 400. It takes no other
 *                  thinking field and only effort `high` or below.
 *   never          Opus 5.5, Fable, Mythos: thinking cannot be switched off,
 *                  so run it at the lowest effort. Leaving the field out would
 *                  run the model's DEFAULT effort inside a caller's tiny
 *                  max_tokens (the tier classifier asks for 8), and thinking
 *                  counts toward max_tokens: no answer at all. The adaptive
 *                  branch of applyThinking raises max_tokens to fit.
 * @param {string} model @returns {ThinkingConfig | undefined}
 */
function thinkingOffFor(model) {
    switch (describeClaudeModel(model).thinkingOff) {
        case 'disabled': return THINKING_DISABLED;
        case 'between_tools': return { thinking: { type: 'between_tools' }, effort: 'low' };
        case 'never': return { thinking: { type: 'adaptive', display: THINKING_DISPLAY }, effort: 'low' };
        default: return undefined;
    }
}

/** @param {import('../claude')} provider @param {string} model @param {import('../claude').ClaudeOptions} [options] @returns {ThinkingConfig | undefined} */
function buildThinking(provider, model, options = {}) {
    const effortRaw = options.reasoningEffort;
    // A model the product drives no thinking on (Haiku) still has to be told
    // to stay off where the API thinks by default (Haiku 5.5): otherwise it
    // thinks, hidden, inside the fast tier's max_tokens.
    if (!provider.supportsReasoning(model)) return thinkingOffFor(model);
    if (effortRaw === 'none') return thinkingOffFor(model);

    // Adaptive-only models reject manual budget_tokens. Legacy 4.x (Opus 4.6 /
    // Sonnet 4.6) still accept it, though adaptive is recommended.
    const adaptiveOnly = provider.isAdaptiveOnlyReasoning(model);
    if (!adaptiveOnly && options.budgetTokens && options.budgetTokens > 0) {
        return { thinking: { type: "enabled", budget_tokens: options.budgetTokens } };
    }

    // Adaptive thinking: effort is passed via output_config (top-level), not
    // nested in thinking. Which levels a model actually accepts is a
    // per-model fact (`xhigh` only arrived with Opus 4.7), so the ladder and
    // the xhigh->max fallback for the ladders without it live in the catalog.
    const effort = resolveEffort(model, effortRaw) || 'medium';
    // `display` is what makes the reasoning visible at all — see
    // THINKING_DISPLAY. The legacy `budget_tokens` path above deliberately
    // leaves it unset: those models already default to 'summarized', so
    // the only thing setting it there could do is break on an older API.
    return { thinking: { type: "adaptive", display: THINKING_DISPLAY }, effort };
}

/**
 * Which tool choice the caller forces, and whether it has to run unforced.
 *
 * Sonnet 5.5, Opus 5.5 and Fable/Mythos 5.1 refuse a forced choice outright
 * (400 `tool_choice: type "tool" and "any" are not supported for this
 * model.`). There the call runs with `auto` plus an explicit instruction
 * naming the tool (forcedToolFallback).
 * @param {import('../claude')} provider @param {string} model @param {import('../claude').ClaudeOptions} options
 * @returns {ForcedChoice}
 */
function forcedChoiceOf(provider, model, options) {
    const tc = /** @type {string | { name?: string, function?: { name?: string } } | undefined} */ (options.toolChoice);
    const forcedName = tc && typeof tc === 'object' ? (tc.name || tc.function?.name || null) : null;
    const forced = tc === 'any' || tc === 'required' || !!forcedName;
    const unforced = forced && (options._noForcedToolChoice || !provider.supportsForcedToolChoice(model));
    return { forcedName, forced, unforced };
}

/**
 * The thinking config once the tool choice is known.
 *
 * Extended thinking is incompatible with a forced tool choice: per
 * https://docs.claude.com/en/docs/agents-and-tools/tool-use/implement-tool-use
 * only `auto` and `none` are allowed while thinking is enabled; `any`/`tool`
 * get a 400 and the whole call fails. Forced choice is the mechanical
 * structured-output path (llmClient.chatForcedTool), where reasoning adds
 * nothing, so thinking yields to the force, never the other way around.
 * Where the call runs unforced, thinking STAYS on: it cannot be switched off
 * on those models anyway, and dropping the config would only lose the effort
 * and the max_tokens headroom.
 * @param {string} model @param {ThinkingConfig | undefined} thinkingConfig @param {ForcedChoice} choice
 * @returns {ThinkingConfig | undefined}
 */
function thinkingUnderChoice(model, thinkingConfig, choice) {
    if (!choice.forced || choice.unforced) return thinkingConfig;
    // Omitting `thinking` means adaptive on the models that think by default,
    // and adaptive + forced choice is a 400: those must send an explicit off.
    if (describeClaudeModel(model).thinkingOnByDefault) return THINKING_DISABLED;
    return undefined;
}

/**
 * Tools and tool_choice. Tools come before system in Anthropic's wire format.
 * Per the mixed-TTL rule ("longer TTL must appear first"), a 5-min breakpoint
 * on tools while system has a 1-hour breakpoint would violate ordering. The
 * system block-1 1h breakpoint already caches "tools + system" as a single
 * prefix, so tools get no breakpoint of their own.
 * @param {import('../claude')} provider @param {DraftParams} params @param {import('../claude').ClaudeOptions} options @param {ForcedChoice} choice
 */
function applyTools(provider, params, options, choice) {
    if (!options.tools || options.tools.length === 0) return;
    params.tools = provider.normalizeTools(options.tools);
    if (options.toolChoice === "auto") params.tool_choice = { type: "auto" };
    // "none": the tools stay defined (a history with tool calls needs them) and no call is made.
    if (options.toolChoice === "none") params.tool_choice = { type: "none" };
    if (choice.unforced) {
        params.tool_choice = { type: "auto" };
        params.system = [...(params.system || []), { type: "text", text: forcedToolInstruction(choice.forcedName) }];
    } else if (options.toolChoice === "any" || options.toolChoice === "required") {
        params.tool_choice = { type: "any" };
    } else if (choice.forcedName) {
        // Force a single named tool. Accept BOTH the bare `{name}` form and
        // the OpenAI wire shape `{type:'function',function:{name}}` that
        // openai-style callers and llmClient.forcedToolChoice emit; Anthropic's
        // SDK only understands `{type:'tool',name}`, so a caller passing the
        // OpenAI shape would otherwise run with tool_choice unset (auto),
        // breaking every forced-structured-output call routed to a Claude model.
        params.tool_choice = { type: "tool", name: choice.forcedName };
    }
}


/**
 * The thinking param and what it implies for effort and max_tokens.
 * @param {DraftParams} params @param {ThinkingConfig} thinkingConfig @param {boolean} [stream]
 */
function applyThinking(params, thinkingConfig, stream = false) {
    params.thinking = thinkingConfig.thinking;
    if (thinkingConfig.thinking.type === 'between_tools') {
        // Thinking off on Sonnet 5.5: no first-response thinking, so no headroom bump.
        if (thinkingConfig.effort) params.output_config = { effort: thinkingConfig.effort };
    } else if (thinkingConfig.thinking.type === 'adaptive') {
        // effort belongs inside output_config per SDK v0.78.0 OutputConfig interface
        if (thinkingConfig.effort) params.output_config = { effort: thinkingConfig.effort };
        // Enough room for thinking + answer (see STREAM_THINKING_MIN_MAX_TOKENS).
        const floor = stream ? Math.max(NON_STREAM_THINKING_MIN_MAX_TOKENS, STREAM_THINKING_MIN_MAX_TOKENS) : NON_STREAM_THINKING_MIN_MAX_TOKENS;
        if (params.max_tokens < floor) params.max_tokens = floor;
    } else if (thinkingConfig.thinking.budget_tokens && params.max_tokens < thinkingConfig.thinking.budget_tokens + 1024) {
        // Legacy budget_tokens mode
        params.max_tokens = thinkingConfig.thinking.budget_tokens + 1024;
    }
}

/**
 * After the thinking config: the output cap, and the drop_block binding on
 * the models with preserved thinking (see THINKING_BINDING_BETA).
 * @param {DraftParams} params @param {string} model @param {import('../claude').ClaudeOptions} options @param {boolean} keepThinking
 */
function finishThinking(params, model, options, keepThinking) {
    // A max_tokens above the model's output cap is a 400. Not for an id that
    // is no Claude id at all: its cap is only a conservative guess.
    const { maxOutput, family, preservedThinking } = describeClaudeModel(model);
    if (family !== 'other' && maxOutput && params.max_tokens > maxOutput) params.max_tokens = maxOutput;
    if (keepThinking && !options._noBlockBinding && params.thinking?.type === 'adaptive' && preservedThinking) {
        params.thinking = { ...params.thinking, block_binding: { prefix_mismatch_behavior: 'drop_block' } };
    }
}

/** @param {import('../claude')} provider @param {string} model @param {any[]} messages @param {any} [options] */
function buildSdkParams(provider, model, messages, options = {}) {
    // Resolved before the history: whether thinking is on decides whether
    // stored thinking blocks are worth replaying at all. Without a thinking
    // param they are dead weight.
    const requested = provider.buildThinking(model, options);
    const choice = forcedChoiceOf(provider, model, options);
    const thinkingConfig = thinkingUnderChoice(model, requested, choice);
    const thinkingActive = !!thinkingConfig && thinkingConfig.thinking.type !== 'disabled';
    const keepThinking = thinkingActive && !options._noThinkingReplay;

    // Only the first system message is top-level `system` (cached for 1h);
    // later ones go after the user turn they precede, so a per-turn block no
    // longer rewrites the cached history. See claude/lateSystem.mts.
    const { stable, body } = layoutSystemMessages(messages);
    const placed = placeLateSystem(provider.normalizeMessages(body, { keepThinking, lateSystem: true }),
        describeClaudeModel(model).midConvSystem);
    const params = {
        model,
        messages: /** @type {SdkParams['messages']} */ (/** @type {unknown} */ (placed.messages)),
        max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    };

    const system = provider.extractSystem([...stable, ...placed.lifted.map((text) => ({ role: 'system', content: text }))]);
    if (system) params.system = system;

    // No sampling params, ever: the SDK sends anthropic-version 2026-10-21,
    // where `temperature` / `top_p` / `top_k` are a 400 on EVERY model, even at
    // their default value (the legacy 4.6 / Haiku 4.5 / 3.x models included).
    // A caller's `options.temperature` is therefore ignored for Claude.

    applyTools(provider, params, options, choice);

    // `between_tools` is Sonnet 5.5's off-switch: clear_thinking is an edit for an on-mode.
    const thinkingOn = thinkingActive && thinkingConfig.thinking.type !== 'between_tools';
    const contextManagement = contextManagementFor(provider, model, options, thinkingOn, !!params.tools);
    if (contextManagement) params.context_management = contextManagement;

    if (thinkingConfig) applyThinking(params, thinkingConfig, !!options._stream);
    finishThinking(params, model, options, keepThinking);

    if (options.responseFormat?.type === 'json_schema' && options.responseFormat.json_schema?.schema) {
        params.output_config = { ...params.output_config,
            format: { type: 'json_schema', schema: stripUnsupportedSchemaKeywords(options.responseFormat.json_schema.schema) } };
    }
    return params;
}


module.exports = {
    DEFAULT_MAX_TOKENS,
    CONTEXT_EDITING_BETA,
    THINKING_BINDING_BETA,
    CONTEXT_EDITING_DISABLED,
    THINKING_DISPLAY,
    KEEP_THINKING_TURNS,
    forcedToolInstruction,
    stripUnsupportedSchemaKeywords,
    buildThinking,
    buildSdkParams,
    requestOptionsFor,
};

/**
 * `context_management` is a beta param the SDK's types do not carry yet.
 * @typedef {import('@anthropic-ai/sdk/resources/messages.js').MessageCreateParamsNonStreaming & { context_management?: { edits: Array<Record<string, unknown>> } }} SdkParams
 */

/**
 * The caller's tool choice: the tool it names, whether it forces one, and
 * whether the force has to run as `auto` plus an instruction.
 * @typedef {{ forcedName: string | null, forced: boolean, unforced: boolean }} ForcedChoice
 */

/**
 * The request while buildSdkParams fills it in.
 * @typedef {{ max_tokens: number, system?: unknown[], tools?: unknown[], tool_choice?: { type: string, name?: string },
 *   thinking?: ThinkingConfig['thinking'], output_config?: { effort?: string } }} DraftParams
 */
