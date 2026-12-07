// @typecheck
/**
 * OpenAI model catalog — capabilities, limits and list prices.
 *
 * Why this file exists: until now every OpenAI fact lived as a regex, scattered
 * over the adapter (`/^gpt-5/` for reasoning, `/nano/` for temperature),
 * openaiModelCaps (`/codex-max/` for xhigh), contextPolicy (400k for
 * `gpt-5|gpt-4.1|o[34]`), modelResolver and three frontend copies. That worked
 * while the family was one shape. It stopped working the moment OpenAI shipped
 * a generation with a DIFFERENT parameter vocabulary — gpt-5.6 dropped
 * `minimal` and added `max`, gpt-6 additionally dropped `none` and refuses
 * `temperature` outright — because a regex can only say "looks like GPT-5", not
 * "accepts this effort value".
 *
 * So the per-model facts live here as data, in the same spirit as
 * ./scalewayModels.js and ./localModels.js, and for the same three jobs:
 *
 *  1. CATALOG — id → display name, category, context window, output cap,
 *     capability flags. `/v1/models` hands back bare ids and nothing else.
 *
 *  2. REQUEST SHAPING FACTS — per-model reasoning-effort vocabulary, whether
 *     `temperature` / `verbosity` are accepted at all, whether tool calls
 *     require the Responses API, and which prompt-cache TTL parameter the
 *     model speaks. Every one of these is a 400 when you get it wrong.
 *
 *  3. LIST PRICES — fallback tariffs for modelCosts, so a model the community
 *     pricing database has not picked up yet is billed at its real rate instead
 *     of falling through to the upper-bound guess (which is the most expensive
 *     rate of every model we know, and lands on real PAYG invoices).
 *
 * Dependency-free on purpose: this is required from the adapter, from cost
 * accounting and from route handlers, so it must not pull in anything that
 * could cycle.
 *
 * Catalog verified 2026-09-15 (the GPT-6.2 cards, the 5.6/6.x prices and their
 * long-context tier re-checked 2026-12-07) against https://developers.openai.com/api/docs/models
 * and .../pricing. Prices are USD per 1M tokens.
 */

// The catalog itself (vocabularies, cache-TTL parameter, OPENAI_MODELS) is data
// in ./openaiModelCatalog.js.
const {
    OPENAI_MODELS,
    EFFORT_GPT6, EFFORT_GPT56, EFFORT_GPT5, EFFORT_CODEX_MAX, EFFORT_PRO, EFFORT_O_SERIES,
    CACHE_TTL_OPTIONS, CACHE_TTL_RETENTION,
} = require('./openaiModelCatalog');

// ─── Endpoints ───────────────────────────────────────────────────────────────
// OpenAI terminates TLS and runs inference inside the selected region on the
// prefixed domains. For a GDPR product the EU one is the interesting part: it
// keeps prompt content out of US processing entirely, which is a different and
// stronger claim than "we have a DPA".
const OPENAI_BASE_URL = 'https://api.openai.com/v1';
const OPENAI_EU_BASE_URL = 'https://eu.api.openai.com/v1';

/** Regional-processing endpoints carry a 10% uplift on eligible models. */
const EU_RESIDENCY_UPLIFT = 1.10;
/** Models released on or after this date are the ones the uplift applies to. */
const EU_UPLIFT_FROM = '2026-03-05';

/** Is this base URL an OpenAI regional-processing endpoint in the EU? */
function isEuResidencyUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
        return new URL(url).hostname.toLowerCase() === 'eu.api.openai.com';
    } catch (_) {
        return /(^|\/\/)eu\.api\.openai\.com/i.test(url);
    }
}

/**
 * Aliases OpenAI publishes alongside the concrete snapshot ids.
 * `gpt-5.6` and `gpt-6.1` resolve to Sol, the frontier member of that family.
 */
const MODEL_ALIASES = Object.freeze({
    'gpt-5.6': 'gpt-5.6-sol',
    'gpt-6': 'gpt-6-astra',
    'gpt-6.1': 'gpt-6.1-sol',
});

// Pro variants are locked to a single effort; codex-max had xhigh before 5.6.
const PRO_MODEL = /^gpt-5(\.\d+)?-pro$/;
const CODEX_MAX = /codex-max/;

/**
 * Canonicalise a model id: drop any `openai/` routing prefix, lowercase, and
 * resolve a published alias to its concrete id. Snapshot suffixes
 * (`-2026-04-30`) are stripped so a dated pin still finds its catalog entry.
 */
function normalizeOpenAIModelId(modelId) {
    if (!modelId || typeof modelId !== 'string') return '';
    let id = modelId.trim().toLowerCase();
    const slash = id.lastIndexOf('/');
    if (slash >= 0) id = id.slice(slash + 1);
    if (MODEL_ALIASES[id]) return MODEL_ALIASES[id];
    if (OPENAI_MODELS[id]) return id;
    // Dated snapshot pin, e.g. gpt-5.6-terra-2026-02-16.
    const undated = id.replace(/-\d{4}-\d{2}-\d{2}$/, '');
    if (OPENAI_MODELS[undated]) return undated;
    if (MODEL_ALIASES[undated]) return MODEL_ALIASES[undated];
    return id;
}

/** Raw catalog entry for an id, or null when it is not a model we know. */
function getOpenAIModel(modelId) {
    return OPENAI_MODELS[normalizeOpenAIModelId(modelId)] || null;
}

/**
 * Parse `gpt-<major>[.<minor>]` into comparable numbers.
 * This is what makes the fallback future-proof: gpt-5.7 and gpt-7 do not exist
 * yet, but they will, and they will follow their generation's rules rather than
 * whatever regex happened to be written today.
 *
 * @returns {{major:number, minor:number}|null}
 */
function _parseGptVersion(id) {
    const m = /^gpt-(\d+)(?:\.(\d+))?/.exec(id);
    if (!m) return null;
    return { major: Number(m[1]), minor: m[2] === undefined ? 0 : Number(m[2]) };
}

/**
 * Capability profile for an id the catalog does not list.
 *
 * Deliberately generation-aware rather than "looks like GPT-5": an unknown
 * gpt-6.x must not inherit gpt-5's `minimal`/`temperature` assumptions, because
 * both are 400s there.
 */
function _guessProfile(id) {
    const v = _parseGptVersion(id);

    if (v && (v.major > 6 || (v.major === 6 && v.minor >= 0))) {
        // gpt-6 and later.
        return {
            cat: 'Reasoning', family: `gpt-${v.major}`,
            context: 1_050_000, maxOutput: 128_000,
            efforts: EFFORT_GPT6, defaultEffort: 'medium',
            vision: true, tools: true, toolsRequireResponses: true,
            temperature: false, verbosity: false,
            cacheTtlParam: CACHE_TTL_OPTIONS,
        };
    }
    if (v && v.major === 5 && v.minor >= 6) {
        // gpt-5.6 and later within the 5 line.
        return {
            cat: 'Reasoning', family: 'gpt-5.6',
            context: 1_050_000, maxOutput: 128_000,
            efforts: EFFORT_GPT56, defaultEffort: 'medium',
            vision: true, tools: true, toolsRequireResponses: false,
            temperature: false, verbosity: false,
            cacheTtlParam: CACHE_TTL_OPTIONS,
        };
    }
    if (v && v.major === 5) {
        return {
            cat: 'Reasoning', family: 'gpt-5',
            context: 400_000, maxOutput: 128_000,
            efforts: CODEX_MAX.test(id) ? EFFORT_CODEX_MAX : EFFORT_GPT5,
            defaultEffort: 'medium',
            vision: true, tools: true, toolsRequireResponses: false,
            temperature: false, verbosity: true,
            cacheTtlParam: CACHE_TTL_RETENTION,
        };
    }
    if (/^o\d/.test(id)) {
        return {
            cat: 'Reasoning', family: 'o-series',
            context: 200_000, maxOutput: 100_000,
            efforts: EFFORT_O_SERIES, defaultEffort: 'medium',
            vision: /^o4/.test(id), tools: true, toolsRequireResponses: false,
            temperature: false, verbosity: false,
            cacheTtlParam: CACHE_TTL_RETENTION,
        };
    }
    // Everything else: a non-reasoning chat model. `/nano/` keeps the
    // long-standing rule that nano variants reject custom temperature.
    return {
        cat: 'Generalist', family: v ? `gpt-${v.major}` : 'other',
        context: 128_000, maxOutput: 16_384,
        efforts: null, defaultEffort: null,
        vision: /gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|gpt-4-vision/.test(id),
        tools: true, toolsRequireResponses: false,
        temperature: !/nano/.test(id), verbosity: false,
        cacheTtlParam: CACHE_TTL_RETENTION,
    };
}

/**
 * Describe an OpenAI model. ALWAYS returns an object — a model OpenAI ships
 * tomorrow gets its generation's profile rather than `undefined`, which is the
 * whole point: the adapter must be able to ask "does this accept temperature"
 * about an id it has never seen.
 *
 * `known` says whether the answer came from the catalog or from the generation
 * fallback, so callers that want to be cautious (pricing, for one) can tell.
 */
function describeOpenAIModel(modelId) {
    const id = normalizeOpenAIModelId(modelId);
    const entry = OPENAI_MODELS[id];
    const base = entry || _guessProfile(id);
    const pro = PRO_MODEL.test(id);

    return {
        id,
        known: !!entry,
        name: base.name || id,
        cat: base.cat || 'Generalist',
        desc: base.desc || '',
        family: base.family || 'other',
        context: base.context ?? null,
        maxInput: base.maxInput ?? null,
        maxOutput: base.maxOutput ?? null,
        // Pro variants accept exactly one effort, whatever their generation
        // otherwise offers — so the lock lives here rather than in every caller.
        efforts: pro ? EFFORT_PRO : (base.efforts || null),
        defaultEffort: pro ? 'high' : (base.defaultEffort || null),
        reasoning: pro || !!base.efforts,
        vision: !!base.vision,
        tools: base.tools !== false,
        toolsRequireResponses: !!base.toolsRequireResponses,
        audio: !!base.audio,
        temperature: base.temperature !== false,
        verbosity: !!base.verbosity,
        cacheTtlParam: base.cacheTtlParam || CACHE_TTL_RETENTION,
        price: base.price || null,
        cutoff: base.cutoff || null,
        released: base.released || null,
        deprecated: base.deprecated || null,
        pro,
    };
}

/** Does this model accept `effort` as a reasoning-effort value? */
function supportsEffort(modelId, effort) {
    const { efforts } = describeOpenAIModel(modelId);
    return !!efforts && efforts.includes(effort);
}

/** Context window (max input tokens), or null when we have no figure. */
function contextWindowFor(modelId) {
    return describeOpenAIModel(modelId).context;
}

/**
 * List price per 1M tokens, `{ input, cachedInput, output }`, or null.
 * Only catalog entries have one — a guessed profile must never invent a tariff.
 */
function getOpenAIListPrice(modelId) {
    const entry = getOpenAIModel(modelId);
    return entry?.price || null;
}

/**
 * The long-context tier of a catalog model, in the shape pricingService's
 * `longCtx` takes (`{ threshold, input, output, cacheRead }`, absolute USD per
 * 1M), or null when the catalog lists none.
 */
function getOpenAILongContextPrice(modelId) {
    const long = getOpenAIModel(modelId)?.price?.longCtx;
    if (!long) return null;
    return { threshold: long.threshold, input: long.input, output: long.output, cacheRead: long.cachedInput };
}

/**
 * Every catalog id that carries a list price, as `{ id, input, output, cacheRead }`
 * in the shape pricingService's FALLBACK_PRICING expects.
 */
function listPricedModels() {
    const out = {};
    for (const [id, entry] of Object.entries(OPENAI_MODELS)) {
        if (!entry.price) continue;
        out[id] = {
            input: entry.price.input,
            output: entry.price.output,
            cacheRead: entry.price.cachedInput,
        };
    }
    return out;
}

/**
 * Does the EU regional-processing uplift apply to this model?
 *
 * The uplift covers models released on or after 2026-03-05. A model we do not
 * recognise is assumed to be new — under-billing a customer is worse than
 * over-billing by 10%, and a genuinely old model is in the catalog.
 * Without a published release date the training cutoff decides: a model is
 * released after its cutoff, so a cutoff on or after the date settles it.
 */
function euUpliftApplies(modelId) {
    const entry = getOpenAIModel(modelId);
    if (!entry) return true;
    const since = entry.released || entry.cutoff;
    if (!since) return false;
    return since >= EU_UPLIFT_FROM;
}

// ─── EU-served model registry ────────────────────────────────────────────────
// Which model ids are currently answered by an EU regional-processing endpoint.
// Same pattern, and same reason, as the Scaleway and local registries: cost
// accounting runs far from the provider record and would otherwise have no way
// to know the call carried the uplift. Populated by getProviderForModel on
// every resolution, so it is warm before any cost is computed.
const _euServedModels = new Set();

function registerEuServedModel(modelId) {
    const id = normalizeOpenAIModelId(modelId);
    if (id) _euServedModels.add(id);
}

function unregisterEuServedModel(modelId) {
    const id = normalizeOpenAIModelId(modelId);
    if (id) _euServedModels.delete(id);
}

function isEuServedModel(modelId) {
    return _euServedModels.has(normalizeOpenAIModelId(modelId));
}

function _resetEuServedRegistry() {
    _euServedModels.clear();
}

/** Retirement notice for a model, or null. */
function getDeprecation(modelId) {
    return getOpenAIModel(modelId)?.deprecated || null;
}

/** The catalog, described — for admin surfaces and tests. */
function listCatalogModels() {
    return Object.keys(OPENAI_MODELS).map(id => describeOpenAIModel(id));
}

module.exports = {
    OPENAI_MODELS,
    OPENAI_BASE_URL,
    OPENAI_EU_BASE_URL,
    EU_RESIDENCY_UPLIFT,
    EU_UPLIFT_FROM,
    isEuResidencyUrl,
    euUpliftApplies,
    registerEuServedModel,
    unregisterEuServedModel,
    isEuServedModel,
    _resetEuServedRegistry,
    MODEL_ALIASES,
    EFFORT_GPT6,
    EFFORT_GPT56,
    EFFORT_GPT5,
    EFFORT_CODEX_MAX,
    EFFORT_PRO,
    EFFORT_O_SERIES,
    CACHE_TTL_OPTIONS,
    CACHE_TTL_RETENTION,
    normalizeOpenAIModelId,
    getOpenAIModel,
    describeOpenAIModel,
    supportsEffort,
    contextWindowFor,
    getOpenAIListPrice,
    getOpenAILongContextPrice,
    listPricedModels,
    getDeprecation,
    listCatalogModels,
};
