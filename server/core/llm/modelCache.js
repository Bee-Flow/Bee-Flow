// @typecheck
/**
 * The per-provider model list, cached, and the lookup over it.
 *
 * Discovery (`adapter.listModels`) is a network call per provider, and the
 * chat path asks "which provider serves this model" on every turn, so the
 * lists are cached: in Redis when there is one (shared across instances and
 * surviving a restart), else in this process for MODEL_CACHE_TTL seconds.
 *
 * Nothing on the chat path waits for a network call it can avoid:
 *   - an expired list is served as is and refreshed in the background
 *     (stale-while-revalidate, at most MODEL_CACHE_STALE_MAX_MS old, one
 *     refresh per provider in flight);
 *   - a provider that answered with no models, or failed, is remembered for
 *     EMPTY_CACHE_TTL_MS, so an unreachable endpoint is not probed (with its
 *     multi-second discovery timeout) on every turn;
 *   - getProviderForModel looks at the providers whose cached list already
 *     holds the model first.
 * invalidateModelCache drops all of it.
 *
 * Every return path also stamps the cost registries (self-hosted → €0,
 * Scaleway → Scaleway's tariff, EU-resident OpenAI → the uplift), because
 * those registries are per process while the Redis cache is not: a freshly
 * restarted server serving a warm cache would otherwise bill a self-hosted
 * model at cloud rates until the entry expired.
 */

const { getRedis } = require('../../db');
const log = require('../../telemetry/log');
const { isLocalProviderType, registerLocalModel } = require('../providers/localModels');
const { registerScalewayModel } = require('../providers/scalewayModels');
const { registerIonosModel } = require('../providers/ionosModels');
const { GreenptUnavailableError, greenptModelId, greenptSelection, isGreenptSelection, registerGreenptModels } = require('../providers/greenptModels.mts');
const { registerMistralModel, setMistralRegionalModel, isMistralRegionalUrl } = require('../providers/mistralModels');
const { isEuResidencyUrl, registerEuServedModel, unregisterEuServedModel } = require('../providers/openaiModels');
const { getProviders, getAIConfig } = require('./providerConfig');
const { resolveModelId } = require('./modelNames');
const { bestEffort } = require('../../utils/bestEffort');

const MODEL_CACHE_TTL = 60; // seconds
/** How old a list may get before a caller has to wait for a fresh one. */
const MODEL_CACHE_STALE_MAX_MS = 6 * 60 * 60 * 1000;
/** How long "no models" (or a failed discovery) is believed. */
const EMPTY_CACHE_TTL_MS = 30 * 1000;
const _modelCache = new Map(); // in-memory fallback: providerId → { models: [], timestamp }
/** @type {Map<string, number>} providerId → until when it counts as empty */
const _emptyUntil = new Map();
/** @type {Map<string, Promise<any>>} providerId → the refresh in flight */
const _refreshing = new Map();

/**
 * Get models for a provider, using cache with 60s TTL.
 * @param {string} providerId - The provider ID to fetch models for
 * @param {boolean} [forceRefresh=false] - Force a cache refresh
 * @returns {Promise<Array<{id, name, serviceTiers?: string[]}>>} List of models
 */
async function getModelsForProvider(providerId, forceRefresh = false) {
    const now = Date.now();

    const providerData = await getProviders();
    const provider = (providerData.providers || []).find(p => p.id === providerId);

    // Mark this provider's models as self-hosted so modelCosts bills them at
    // €0. The decision keys off the provider's STORED type — never off the
    // adapter that happened to be resolved, which can come from a URL guess.
    // Getting that wrong in the other direction would zero out a paid endpoint.
    //
    // Applied on EVERY return path, cache hits included: the registry is
    // per-process while the model cache outlives the process (Redis), so a
    // freshly restarted server serving a warm cache would otherwise bill
    // self-hosted models at cloud rates until the cache expired.
    const isLocal = !!provider && isLocalProviderType(provider.type);
    const isScaleway = !!provider && provider.type === 'scaleway';
    const isIonos = !!provider && provider.type === 'ionos';
    const isMistral = !!provider && provider.type === 'mistral';
    const isMistralRegional = isMistral && isMistralRegionalUrl(provider.url);
    const isOpenAILike = !!provider && (provider.type === 'openai' || provider.type === 'azure');
    const isEu = isOpenAILike && isEuResidencyUrl(provider.url);
    /**
     * @param {{ id: string; name: string; }[]} models
     */
    const registerIfLocal = (models) => {
        if (provider.type === 'greenpt') registerGreenptModels(models);
        if (isLocal) {
            for (const m of models) registerLocalModel(m?.id);
        }
        // Scaleway needs the same treatment for the opposite reason: its models
        // are open weights sold by other hosts too, so cost accounting must be
        // pinned to Scaleway's own tariff rather than a fuzzy price match.
        if (isScaleway) {
            for (const m of models) registerScalewayModel(m?.id);
        }
        // IONOS: same reasoning as Scaleway.
        if (isIonos) {
            for (const m of models) registerIonosModel(m?.id);
        }
        // Mistral too: Ministral and Mistral Small are open weights sold by
        // other hosts, and the regional endpoints cost 1.1× — both facts live
        // on the provider record, which cost accounting never sees.
        if (isMistral) {
            for (const m of models) {
                registerMistralModel(m?.id);
                setMistralRegionalModel(m?.id, isMistralRegional);
            }
        }
        // Same again for EU regional processing — see getProviderForModel.
        if (isOpenAILike) {
            for (const m of models) {
                if (isEu) registerEuServedModel(m?.id);
                else unregisterEuServedModel(m?.id);
            }
        }
        return models;
    };

    if (!provider) {
        log.warn(`[ModelCache] Provider ${providerId} not found`);
        return [];
    }

    // Try Redis first, then in-memory fallback
    if (!forceRefresh) {
        const r = getRedis();
        if (r) {
            try {
                const val = await r.get(`bf:mcache:${providerId}`);
                if (val) {
                    const models = JSON.parse(val);
                    _modelCache.set(providerId, { models, timestamp: now }); // keep in-memory in sync
                    return registerIfLocal(models);
                }
            } catch (err) { bestEffort('core/llm/modelCache:getModelsForProvider', err); /* fall through */ }
        }
        const cached = _modelCache.get(providerId);
        // Fresh: only without Redis (with Redis, the shared entry above is the
        // source of truth and its absence means it expired or was dropped).
        if (!r && cached && (now - cached.timestamp) < MODEL_CACHE_TTL * 1000) {
            return registerIfLocal(cached.models);
        }
        if (provider.type !== 'greenpt' && cached && (now - cached.timestamp) < MODEL_CACHE_STALE_MAX_MS) {
            _refreshInBackground(provider);
            return registerIfLocal(cached.models);
        }
        if ((_emptyUntil.get(providerId) || 0) > now) return [];
    }

    return registerIfLocal(await _discover(provider));
}

/** Refresh one provider's list off the request path; one at a time each. */
function _refreshInBackground(provider) {
    if (_refreshing.has(provider.id)) return;
    const p = _discover(provider)
        .catch((e) => log.warn(`[ModelCache] Background refresh failed for ${provider.name}: ${e.message}`))
        .finally(() => _refreshing.delete(provider.id));
    _refreshing.set(provider.id, p);
}

/**
 * Ask the provider for its models and store the answer: a list in the cache,
 * nothing (or a failure) as a short-lived "empty".
 */
async function _discover(provider) {
    const providerId = provider.id;
    const now = Date.now();
    const { getAdapter } = require('../providers');
    const adapter = getAdapter(provider.type, provider.url);
    const baseUrl = (provider.url || '').replace(/\/+$/, '');

    log.info(`[ModelCache] Fetching models for ${provider.name}`);
    /** @type {{ id: string; name: string; }[]} */
    let models;
    try {
        models = await adapter.listModels(provider.apiKey, baseUrl, {
            project: provider.project,
            location: provider.location,
            serviceAccountKey: provider.serviceAccountKey,
        });
    } catch (e) {
        _emptyUntil.set(providerId, Date.now() + EMPTY_CACHE_TTL_MS);
        throw e;
    }

    if (models.length > 0) {
        _emptyUntil.delete(providerId);
        _modelCache.set(providerId, { models, timestamp: now });
        const r = getRedis();
        if (r) {
            try { await r.set(`bf:mcache:${providerId}`, JSON.stringify(models), 'EX', MODEL_CACHE_TTL); } catch (_) { bestEffort('core/llm/modelCache:_discover', _); /* shared model cache write failed, the in-memory cache still serves */ }
        }
        log.info(`[ModelCache] Cached ${models.length} models for ${provider.name}`);
    } else {
        // An empty regional catalogue supersedes the last successful list,
        // including on a forced refresh inside its TTL.
        if (provider.type === 'greenpt') invalidateModelCache(providerId);
        _emptyUntil.set(providerId, Date.now() + EMPTY_CACHE_TTL_MS);
        log.info(`[ModelCache] ${provider.name} has no models; not asking again for ${EMPTY_CACHE_TTL_MS / 1000}s`);
    }
    return models;
}

/**
 * Invalidate model cache for a specific provider or all providers.
 * Call this when provider config changes (add/update/delete).
 * @param {string} [providerId]
 */
function invalidateModelCache(providerId) {
    const r = getRedis();
    if (providerId) {
        _modelCache.delete(providerId);
        _emptyUntil.delete(providerId);
        if (r) { r.del(`bf:mcache:${providerId}`).catch((e) => bestEffort('core/llm/modelCache:invalidateModelCache', e)); }
    } else {
        // Clear all model cache keys
        if (r) {
            r.keys('bf:mcache:*').then(keys => {
                if (keys.length) r.del(...keys).catch((e) => bestEffort('core/llm/modelCache:invalidateModelCache#3', e));
            }).catch((e) => bestEffort('core/llm/modelCache:invalidateModelCache#2', e));
        }
        _modelCache.clear();
        _emptyUntil.clear();
    }
}

/**
 * Get all model IDs from the model cache (across all providers).
 * Returns objects with provider info to differentiate same-named models.
 */
async function getAllCachedModelIds() {
    // The provider records live in config `ai` (ai.providers), the same source
    // getProviderForModel reads. An `ai_providers` key was read here before,
    // but nothing ever wrote it, so every model was listed as provider 'Unknown'.
    const { providers = [] } = await getProviders();
    const providerMap = {};
    for (const p of providers) {
        providerMap[p.id] = { name: p.name, type: p.type };
    }

    const result = [];
    const seen = new Set();
    for (const [providerId, entry] of _modelCache) {
        const prov = providerMap[providerId] || { name: 'Unknown', type: 'unknown' };
        for (const m of entry.models) {
            const id = prov.type === 'greenpt' ? greenptSelection(m.id) : m.id;
            const key = `${prov.name}::${id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            result.push({
                id,
                providerName: prov.name,
                providerType: prov.type,
            });
        }
    }
    return result;
}

/**
 * The AI config record the chat paths read: the default provider's, or the one that owns a model.
 * @typedef {{
 *   url: string, model: string, apiKey: string,
 *   providerType?: string | null, providerId?: string, providerName?: string,
 *   mistralApiKey?: string | null, lakeraApiKey?: string, mistralOcrApiKey?: string | null,
 *   regexGuardrails?: { enabled?: boolean, action?: string, rules?: { id: string, pattern?: string, name?: string, [k: string]: unknown }[], collections?: { id: string, name?: string, ruleIds?: string[], [k: string]: unknown }[], [k: string]: unknown } | null,
 *   piiFailureMode?: string,
 *   piiDetectionEnabled?: boolean, piiDetectionCategories?: string[] | null, piiDetectionConfidenceThreshold?: number,
 *   piiDetectionAction?: string, piiDetectionScope?: { userInput: boolean, agentOutput: boolean },
 *   embeddingModel?: string | null, embeddingProviderId?: string | null,
 *   providers?: unknown[], defaultProviderId?: string | null,
 *   project?: string | null, location?: string | null, serviceAccountKey?: string | null,
 * }} AIConfig
 */

/**
 * The provider config for a specific model: queries all providers to find which one owns it.
 * @param {string} modelId
 * @returns {Promise<AIConfig>}
 */
async function getProviderForModel(modelId) {
    // Resolve display names to model IDs
    modelId = resolveModelId(modelId) || modelId;
    const { providers = [] } = await getProviders();
    const greenpt = isGreenptSelection(modelId);
    if (!greenpt && !providers.length) {
        return getAIConfig(); // Fallback to default config
    }
    // Keep the two catalogues separate in both directions. An existing bare
    // selection must never fail over to a newly connected external provider.
    const candidates = providers.filter(p => (p.type === 'greenpt') === greenpt);
    if (greenpt) modelId = greenptModelId(modelId);

    // Try to find the model in each provider's model list. Providers whose
    // cached list already holds it go first, so the usual turn needs no
    // network call at all; the rest keep their configured order.
    const holds = (p) => !!_modelCache.get(p.id)?.models?.some((m) => m?.id === modelId);
    const holders = candidates.filter(holds);
    const rest = candidates.filter((p) => !holds(p));
    let prefetched = false;
    for (const provider of [...holders, ...rest]) {
        // Past the providers known to hold it: fetch every remaining list at
        // once, so a cold cache costs the slowest provider, not the sum of all
        // of them. The loop below then reads them in configured order.
        if (!prefetched && !holders.includes(provider)) {
            prefetched = true;
            await Promise.allSettled(rest.map((p) => getModelsForProvider(p.id)));
        }
        try {
            const models = await getModelsForProvider(provider.id);
            const modelIds = models.map(m => m.id);

            // Check if this provider has the model
            if (modelIds.includes(modelId)) {
                log.info(`[AIAgent] Model ${modelId} found in provider: ${provider.name}`);
                // Remember that this model is served from the customer's own
                // hardware. modelCosts reads the registry to bill it at €0 —
                // without this it would hit the unknown-model upper bound and
                // a self-hosted Qwen would be charged at frontier rates.
                if (isLocalProviderType(provider.type)) registerLocalModel(modelId);
                // Same reasoning, opposite direction: Scaleway serves open
                // weights that other hosts also sell, so pin the price to
                // Scaleway's tariff instead of letting the fuzzy match pick a
                // host at random. Keyed on the STORED type, never the adapter.
                if (provider.type === 'scaleway') registerScalewayModel(modelId);
                if (provider.type === 'ionos') registerIonosModel(modelId);
                // Mistral: its own price, plus the regional uplift when the
                // provider points at api.eu / api.us (and not when it moves back).
                // Azure: which model sits behind a custom-named deployment, for
                // pricing, the context window and the reasoning defaults.
                if (provider.type === 'azure') {
                    await require('../providers/azureDeployments').refreshAzureDeployments();
                }
                if (provider.type === 'mistral') {
                    registerMistralModel(modelId);
                    setMistralRegionalModel(modelId, isMistralRegionalUrl(provider.url));
                }
                // And once more for EU regional processing: an OpenAI provider
                // pointed at eu.api.openai.com is billed with a 10% uplift, and
                // cost accounting runs far from this record. Registering (and
                // UNregistering) on every resolution keeps the flag following
                // the provider when an admin switches the endpoint back.
                if (provider.type === 'openai' || provider.type === 'azure') {
                    if (isEuResidencyUrl(provider.url)) registerEuServedModel(modelId);
                    else unregisterEuServedModel(modelId);
                }
                return {
                    url: (provider.url || '').replace(/\/$/, ''),
                    model: greenpt ? greenptSelection(modelId) : modelId,
                    apiKey: provider.apiKey || '',
                    providerId: provider.id,
                    providerName: provider.name,
                    providerType: provider.type,
                    project: provider.project || null,
                    location: provider.location || null,
                    serviceAccountKey: provider.serviceAccountKey || null,
                };
            }
        } catch (e) {
            log.error(`[AIAgent] Failed to check models for ${provider.name}:`, /** @type {Error} */ (e).message);
        }
    }

    if (greenpt) throw new GreenptUnavailableError(modelId);
    // Model not found in any provider — fail instead of silently falling back
    log.error(`[AIAgent] Model ${modelId} not found in any configured provider`);
    throw new Error(`Model "${modelId}" not found in any configured provider. Check your model tier configuration.`);
}

/**
 * Fill every provider's model list at once, in the background of boot, so the
 * first chat turn after a restart or deploy does not discover them one by one
 * while the person waits. A provider that fails is remembered as empty for a
 * short while (EMPTY_CACHE_TTL_MS) like on any other path; nothing throws.
 * @returns {Promise<void>}
 */
async function warmModelCache() {
    try {
        const { providers = [] } = await getProviders();
        const t0 = Date.now();
        await Promise.allSettled(providers.map((p) => getModelsForProvider(p.id)));
        if (providers.length) log.info(`[ModelCache] warmed ${providers.length} provider list(s) in ${Date.now() - t0}ms`);
    } catch (err) {
        bestEffort('core/llm/modelCache:warmModelCache', err);
    }
}

module.exports = {
    MODEL_CACHE_TTL,
    warmModelCache,
    getModelsForProvider,
    invalidateModelCache,
    getAllCachedModelIds,
    getProviderForModel,
};
