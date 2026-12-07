// @typecheck
/**
 * Claude model catalog — capabilities, limits and list prices.
 *
 * Why this file exists: until now every Claude fact lived as a regex, scattered
 * over the adapter (`/^claude-(opus-4-[78]|sonnet-5|…)/` for "rejects
 * temperature"), contextPolicy (1M vs 200k), modelResolver, builderModelProfiles,
 * attachmentProcessor, appStudio/aiRuntime and two frontend copies. That worked
 * while the family was one shape. It stopped working the moment Anthropic
 * shipped generations with a DIFFERENT parameter vocabulary — Opus 4.7 dropped
 * `temperature` and `budget_tokens`, Opus 5 turned thinking ON by default and
 * capped `disabled` at `high` effort, Fable 5.1 refuses forced `tool_choice`
 * outright — because a regex can only say "looks like Opus 4", not "accepts
 * this parameter".
 *
 * It had already cost us two live defects:
 *   - `claude-opus-5` did not match the adapter's adaptive-only regex, so it
 *     was sent `temperature: 1` (and `budget_tokens` when a budget was set).
 *     Opus 5 answers both with a 400.
 *   - The vision regex in core/agentRuntime/attachmentProcessor.js drifted out
 *     of sync with the adapter's and silently omitted Sonnet 5 and Fable 5,
 *     disabling the PDF-vision fallback for models we already ship.
 *
 * So the per-model facts live here as data, in the same spirit as
 * ./openaiModels.js, ./scalewayModels.js and ./localModels.js, and for the same
 * three jobs:
 *
 *  1. CATALOG — id → display name, category, context window, output cap,
 *     capability flags. `/v1/models` hands back bare ids and nothing else.
 *
 *  2. REQUEST SHAPING FACTS — per-model effort vocabulary, whether the model
 *     accepts `budget_tokens` at all, whether forced
 *     `tool_choice` is allowed, and the minimum cacheable prefix. Every one of
 *     these is a 400 (or a silently uncached prompt) when you get it wrong.
 *
 *  3. LIST PRICES — fallback tariffs for modelCosts, so a model the community
 *     pricing database has not picked up yet is billed at its real rate instead
 *     of falling through to the upper-bound guess (which is the most expensive
 *     rate of every model we know, and lands on real PAYG invoices). Before
 *     this file, pricingService's FALLBACK_PRICING had zero Anthropic entries.
 *
 * Dependency-free on purpose: this is required from the adapter, from cost
 * accounting and from route handlers, so it must not pull in anything that
 * could cycle.
 *
 * The catalog data lives in ./claudeModelCatalog.mts.
 */

'use strict';

// The catalog itself (data) and the vocabularies it uses.
const {
    EFFORT_FULL, EFFORT_NO_XHIGH,
    THINKING_ADAPTIVE, THINKING_ALWAYS, THINKING_BUDGET, THINKING_NONE,
    CLAUDE_MODELS,
} = require('./claudeModelCatalog.mts');

// ─── Cache-write premiums ────────────────────────────────────────────────────
// Anthropic charges a premium on cache WRITES, and unlike the read discount it
// depends on the TTL the request asked for. Uniform across the family, so these
// are constants rather than per-entry fields — but they live here so every
// Anthropic tariff is in one file.
const CACHE_WRITE_5M = 1.25;
const CACHE_WRITE_1H = 2.0;

// Family ranking for "which of these two models is stronger" decisions
// (automation/builderModelProfiles.js). Higher wins.
const FAMILY_RANK = Object.freeze({ fable: 3, mythos: 3, opus: 2, sonnet: 1, haiku: 0 });

/** Aliases Anthropic publishes alongside the concrete ids. */
const MODEL_ALIASES = Object.freeze({
    'claude-fable': 'claude-fable-5-2',
    'claude-mythos': 'claude-mythos-5-2',
    'claude-opus': 'claude-opus-5-5',
    'claude-sonnet': 'claude-sonnet-5-5',
    'claude-haiku': 'claude-haiku-5-5',
});

/**
 * Canonicalise a model id.
 *
 * Handles the four shapes the same model arrives in across our providers:
 *   claude-opus-5                  — Claude API
 *   anthropic.claude-opus-5        — Amazon Bedrock
 *   anthropic/claude-opus-5        — OpenRouter-style routing prefix
 *   claude-opus-4-5@20251101       — Vertex AI dated snapshot
 *   claude-haiku-4-5-20251001      — Claude API dated snapshot
 * @param {string} modelId
 */
function normalizeClaudeModelId(modelId) {
    if (!modelId || typeof modelId !== 'string') return '';
    let id = modelId.trim().toLowerCase();

    // Routing prefixes: `anthropic/…` or a bare vendor path.
    const slash = id.lastIndexOf('/');
    if (slash >= 0) id = id.slice(slash + 1);
    // Bedrock's dotted vendor prefix.
    if (id.startsWith('anthropic.')) id = id.slice('anthropic.'.length);
    // Vertex pins the snapshot with `@`, not `-`.
    const at = id.indexOf('@');
    if (at > 0) id = id.slice(0, at);

    if (MODEL_ALIASES[id]) return MODEL_ALIASES[id];
    if (CLAUDE_MODELS[id]) return id;

    // Dated snapshot pin, e.g. claude-haiku-4-5-20251001. Eight digits, so this
    // can never eat a version segment like the `-8` of claude-opus-4-8.
    const undated = id.replace(/-\d{8}$/, '');
    if (CLAUDE_MODELS[undated]) return undated;
    if (MODEL_ALIASES[undated]) return MODEL_ALIASES[undated];
    return undated || id;
}

/**
 * Raw catalog entry for an id, or null when it is not a model we know.
 * @param {string} modelId
 */
function getClaudeModel(modelId) {
    return CLAUDE_MODELS[normalizeClaudeModelId(modelId)] || null;
}

/**
 * Is this id an Anthropic model at all?
 * @param {string} modelId
 */
function isClaudeModelId(modelId) {
    const id = normalizeClaudeModelId(modelId);
    return !!id && /^claude-/.test(id);
}

/**
 * Parse `claude-<family>-<major>[-<minor>]` into comparable parts.
 *
 * Note Anthropic's two id schemes: modern ids are family-first
 * (`claude-opus-4-8`), legacy 3.x ids are number-first
 * (`claude-3-5-sonnet-20241022`). Both are handled, because a customer config
 * can still carry the old one.
 *
 * @returns {{family:string, generation:number}|null}
 * @param {string} id
 */
function _parseClaudeVersion(id) {
    // Modern: claude-opus-4-8, claude-sonnet-5, claude-fable-5-1
    let m = /^claude-(fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(id);
    if (m) {
        const minor = m[3] ? Number(m[3]) : 0;
        return { family: m[1], generation: Number(`${m[2]}.${minor}`) };
    }
    // Legacy number-first: claude-3-5-sonnet-…, claude-3-opus-…
    m = /^claude-(\d{1,2})(?:-(\d{1,2}))?-(opus|sonnet|haiku)/.exec(id);
    if (m) {
        const minor = m[2] ? Number(m[2]) : 0;
        return { family: m[3], generation: Number(`${m[1]}.${minor}`) };
    }
    return null;
}

/**
 * Profile for an id the catalog has never heard of.
 *
 * This is what makes the fallback future-proof: claude-opus-6 and
 * claude-sonnet-5-5 do not exist yet, but they will, and they should follow
 * their generation's rules rather than whatever regex happened to be written
 * today. An `undefined` here is exactly the failure that made claude-opus-5
 * send `temperature: 1` to a model that 400s on it.
 *
 * The bias is deliberately toward the NEWER surface: a wrongly-omitted
 * parameter costs little, while a wrongly-sent one is a hard 400.
 * @param {string} id
 * @returns {ModelEntry}
 */
function _guessProfile(id) {
    const v = _parseClaudeVersion(id);
    if (!v) {
        // Not parseable as a Claude id at all. Assume the modern surface and a
        // conservative window; never guess a price.
        return {
            name: id, cat: 'Generalist', family: 'other', generation: 0,
            context: 200_000, maxOutput: 8192,
            thinking: THINKING_ADAPTIVE, efforts: EFFORT_FULL, defaultEffort: 'medium',
            vision: false, tools: true,
            forcedToolChoice: true, midConvSystem: false, contextEditing: false,
            cacheMinTokens: 4096,
        };
    }

    const { family, generation } = v;
    const modern = generation >= 4.7;   // budget_tokens removed
    const gen5 = generation >= 5;

    // Fable/Mythos are an always-thinking family regardless of generation.
    const fableLike = family === 'fable' || family === 'mythos';
    // Haiku stays non-reasoning for the product. On 5+ the API thinks adaptively when `thinking` is omitted, so the only thing we send is an explicit off-switch.
    const haiku = family === 'haiku';

    // Claude 3.x has no extended thinking as this product drives it, and sending
    // a `thinking` param to one is an error — the adapter's old supportsReasoning
    // regex (`^claude-(opus|sonnet)-[45]`) never matched a 3.x id, and that
    // behaviour is preserved rather than changed by the catalog.
    const legacy3x = generation < 4;

    /** @type {string} */
    let thinking = THINKING_BUDGET;
    if (fableLike) thinking = THINKING_ALWAYS;
    else if (haiku || legacy3x) thinking = THINKING_NONE;
    else if (modern) thinking = THINKING_ADAPTIVE;

    return {
        name: id,
        cat: (fableLike || family === 'opus') ? 'Reasoning' : 'Generalist',
        family, generation,
        context: (fableLike || gen5 || generation >= 4.6) && !(haiku && generation < 5.5) ? 1_000_000 : 200_000,
        maxOutput: generation >= 4.6 ? 128_000 : (generation < 4 ? 8192 : (family === 'opus' && generation < 4.5 ? 32_000 : 64_000)), // models overview: 128K from 4.6 on (Haiku 5.x too), 32K Opus 4.0/4.1, else 64K; too high is a 400
        thinking, ...(haiku && gen5 ? { thinkingOnByDefault: true, disableThinkingMaxEffort: 'high' } : {}),
        efforts: (haiku || legacy3x) ? null : (modern || fableLike ? EFFORT_FULL : EFFORT_NO_XHIGH),
        defaultEffort: (haiku || legacy3x) ? null : 'medium',
        vision: true,
        tools: true,
        // Forced tool choice was removed from Fable 5.1 on, and from Opus 5.5
        // and Sonnet 5.5 on (`tool_choice: type "tool" and "any" are not
        // supported for this model.`). Haiku 5.5 still accepts it. Later non-Haiku
        // generations are assumed to keep it removed: a wrongly-unforced call still answers through the adapter's
        // `auto` fallback, a wrongly-forced one is a hard 400.
        forcedToolChoice: !((fableLike && generation >= 5.1) || (!haiku && generation >= 5.5)),
        midConvSystem: fableLike || (family === 'opus' && generation >= 4.8) || generation >= 5.5,
        preservedThinking: (fableLike && generation >= 5.1) || generation >= 5.5,
        contextEditing: generation >= 4,
        refusalStop: fableLike || gen5,
        cacheMinTokens: gen5 || fableLike ? 512 : (generation >= 4.8 ? 1024 : 4096),
        // No price: a guessed tariff on a real invoice is worse than no tariff.
    };
}

/**
 * Everything the rest of the codebase needs to know about a Claude model.
 * Always returns a full object — never undefined fields — so callers can read
 * a property without a guard.
 *
 * `known` says whether the answer came from the catalog or from the generation
 * fallback, so callers that want to be cautious (pricing, for one) can tell.
 * @param {string} modelId
 */
function describeClaudeModel(modelId) {
    const id = normalizeClaudeModelId(modelId);
    const entry = CLAUDE_MODELS[id];
    const base = entry || _guessProfile(id);

    const thinking = base.thinking || THINKING_NONE;
    let thinkingOff = base.thinkingOff || 'omit';
    if (!base.thinkingOff && thinking === THINKING_ALWAYS) thinkingOff = 'never';
    else if (!base.thinkingOff && base.thinkingOnByDefault) thinkingOff = 'disabled';
    return {
        id,
        known: !!entry,
        name: base.name || id,
        cat: base.cat || 'Generalist',
        desc: base.desc || '',
        family: base.family || 'other',
        generation: base.generation ?? 0,
        rank: FAMILY_RANK[base.family] ?? -1,
        context: base.context ?? null,
        maxOutput: base.maxOutput ?? null,
        thinking,
        // Does the model do extended thinking at all, as this product drives it?
        reasoning: thinking !== THINKING_NONE,
        // Rejects budget_tokens AND sampling params. This is the fact the old
        // isAdaptiveOnlyReasoning regex expressed — and got wrong for Opus 5.
        adaptiveOnly: thinking === THINKING_ADAPTIVE || thinking === THINKING_ALWAYS,
        thinkingOnByDefault: !!base.thinkingOnByDefault,
        disableThinkingMaxEffort: base.disableThinkingMaxEffort || null,
        thinkingOff,
        preservedThinking: !!base.preservedThinking,
        efforts: base.efforts || null,
        defaultEffort: base.defaultEffort || null,
        vision: !!base.vision,
        // Native PDF document blocks ride the same capability: anything that
        // can see an image can take a document block.
        documents: !!base.vision,
        tools: base.tools !== false,
        forcedToolChoice: base.forcedToolChoice !== false,
        midConvSystem: !!base.midConvSystem,
        contextEditing: !!base.contextEditing,
        refusalStop: !!base.refusalStop,
        cacheMinTokens: base.cacheMinTokens ?? 4096,
        price: base.price || null,
        released: base.released || null,
        deprecated: base.deprecated || null,
    };
}

/**
 * Coerce a requested effort to one this model actually accepts.
 *
 * Replaces the adapter's EFFORT_MAP_XHIGH / EFFORT_MAP_LEGACY pair. The legacy
 * mapping of `xhigh` → `max` is preserved: on a ladder without `xhigh`, asking
 * for more than `high` should mean `max`, not silently drop to the default.
 * @param {string} modelId
 */
function resolveEffort(modelId, requested) {
    const { efforts, defaultEffort } = describeClaudeModel(modelId);
    if (!efforts) return null;
    const want = String(requested || '').toLowerCase();
    if (efforts.includes(want)) return want;
    // `minimal` is an OpenAI word that reaches us through shared tier config.
    if (want === 'minimal') return 'low';
    if (want === 'xhigh') return efforts.includes('max') ? 'max' : 'high';
    return defaultEffort || 'medium';
}

/**
 * Does this model accept `effort` as a reasoning-effort value?
 * @param {string} modelId
 */
function supportsEffort(modelId, effort) {
    const { efforts } = describeClaudeModel(modelId);
    return !!efforts && efforts.includes(effort);
}

/**
 * Context window (max input tokens) for a Claude id.
 * @param {string} modelId
 */
function contextWindowFor(modelId) {
    return describeClaudeModel(modelId).context;
}

/**
 * List price for a model, or null when we only guessed at the model.
 * Never invents a tariff — an invented number on an invoice is worse than a
 * known-missing one.
 * @param {string} modelId
 */
function getClaudeListPrice(modelId) {
    const entry = getClaudeModel(modelId);
    return entry && entry.price ? entry.price : null;
}

/**
 * Fallback tariffs in the exact shape pricingService.FALLBACK_PRICING expects.
 * Without this, that map would be OpenAI-only, so any Claude model the
 * community pricing database has not picked up yet would fall through to the
 * upper-bound rates.
 */
function listPricedModels() {
    /** @type {Record<string, { input: number; output: number; cacheRead: number; longCtx?: { threshold: number; input: number; output: number; cacheRead: number } }>} */
    const out = {};
    for (const [id, entry] of Object.entries(CLAUDE_MODELS)) {
        if (!entry.price) continue;
        const { longCtx } = /** @type {ModelEntry['price'] & {}} */ (entry.price);
        out[id] = {
            input: entry.price.input,
            output: entry.price.output,
            cacheRead: entry.price.cachedInput,
            // pricingService's long-context shape (what it reads from the community data).
            ...(longCtx ? { longCtx: { threshold: longCtx.threshold, input: longCtx.input, output: longCtx.output, cacheRead: longCtx.cachedInput } } : {}),
        };
    }
    return out;
}

/**
 * Cache-write multiplier for a TTL. Anthropic bills writes above the input
 * rate; the premium depends on the TTL the request asked for.
 * @param {string | null} ttl
 */
function cacheWriteMultiplier(ttl) {
    return ttl === '1h' ? CACHE_WRITE_1H : CACHE_WRITE_5M;
}

/**
 * Cache-read discount as a fraction of the input rate.
 * @param {string} modelId
 */
function cacheReadDiscount(modelId) {
    const price = getClaudeListPrice(modelId);
    if (price && price.input > 0 && Number.isFinite(price.cachedInput)) {
        return price.cachedInput / price.input;
    }
    return 0.1; // the family-wide default
}

/** Catalog ids, for admin pickers and the /api model list. */
function listCatalogModels() {
    return Object.entries(CLAUDE_MODELS).map(([id, e]) => ({
        id,
        name: e.name,
        cat: e.cat,
        desc: e.desc || '',
        context: e.context,
        maxOutput: e.maxOutput,
        reasoning: e.thinking !== THINKING_NONE,
        vision: !!e.vision,
        input: e.price ? e.price.input : null,
        output: e.price ? e.price.output : null,
        deprecated: e.deprecated || null,
    }));
}

/**
 * Deprecation record for an id, or null.
 * @param {string} modelId
 */
function getDeprecation(modelId) {
    const entry = getClaudeModel(modelId);
    return (entry && entry.deprecated) || null;
}

module.exports = {
    CLAUDE_MODELS,
    MODEL_ALIASES,
    EFFORT_FULL,
    EFFORT_NO_XHIGH,
    THINKING_ADAPTIVE,
    THINKING_ALWAYS,
    THINKING_BUDGET,
    THINKING_NONE,
    CACHE_WRITE_5M,
    CACHE_WRITE_1H,
    FAMILY_RANK,
    normalizeClaudeModelId,
    getClaudeModel,
    isClaudeModelId,
    describeClaudeModel,
    resolveEffort,
    supportsEffort,
    contextWindowFor,
    getClaudeListPrice,
    listPricedModels,
    cacheWriteMultiplier,
    cacheReadDiscount,
    listCatalogModels,
    getDeprecation,
};

/** @typedef {import('./claudeModelCatalog.mts').ModelEntry} ModelEntry */
