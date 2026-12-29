// @typecheck strict
const CatalogProvider = require('./catalogProvider');
const { describeLocalModel } = require('./localModels');
const { fetchFixedEndpoint } = require('../../utils/fixedEndpointFetch.mts');
const log = require('../../telemetry/log');
const { GREENPT_BASE_URL, clampGreenptTokens, greenptModelId, priceGreenptModels } = require('./greenptModels.mts');

class GreenptProvider extends CatalogProvider {
    constructor() {
        super('greenpt', {
            label: 'GreenPT EU',
            describe: id => {
                const { cat, reasoning, vision, tools } = describeLocalModel(greenptModelId(id));
                return { id, name: greenptModelId(id), cat, reasoning, vision, tools, greenpt: true };
            },
            normalizeReasoningEffort: () => null,
            clampMaxTokens: clampGreenptTokens,
            fetch: (url, init) => fetchFixedEndpoint(url, { ...init, redirect: 'error' }),
        });
    }

    /** @param {string} [apiKey] @param {string | null} [_baseUrl] */
    async listModels(apiKey, _baseUrl) {
        if (!apiKey) return [];
        const models = await super.listModels(apiKey, GREENPT_BASE_URL);
        if (!models.length) return [];
        // Never put credentials on the public price request. A feed outage
        // leaves the EU models available but explicitly unpriced.
        let feed;
        try {
            const response = await fetchFixedEndpoint(`${GREENPT_BASE_URL}/pricing`, { redirect: 'error', timeoutMs: 8000 });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            feed = await response.json();
        } catch (error) {
            log.warn(`[GreenPT EU] /v1/pricing failed: ${/** @type {Error} */ (error).message}`);
        }
        return priceGreenptModels(models, feed);
    }

    /**
     * The billed model and the response format must match the request, even
     * when a caller supplies extra OpenAI-compatible body fields.
     * @param {string} model
     * @param {unknown[]} messages
     * @param {import('./base').BodyOptions & { reasoningEffort?: string }} [options]
     */
    buildRequestBody(model, messages, options = {}) {
        const body = super.buildRequestBody(model, messages, options);
        body.model = greenptModelId(model);
        body.stream = !!options.stream;
        if (body.stream) {
            body.stream_options = { .../** @type {Record<string, unknown>} */ (body.stream_options), include_usage: true };
        } else {
            delete body.stream_options;
        }
        return body;
    }

    /**
     * @param {string} _baseUrl
     * @param {Record<string, string>} headers
     * @param {Record<string, unknown>} body
     * @param {AbortSignal | undefined} signal
     */
    _postCompletion(_baseUrl, headers, body, signal) {
        if (!headers.Authorization) throw new Error('GreenPT EU requires an API key.');
        return fetchFixedEndpoint(`${GREENPT_BASE_URL}/chat/completions`, {
            method: 'POST', headers, signal, redirect: 'error',
            body: JSON.stringify(body),
        });
    }
}

module.exports = GreenptProvider;
