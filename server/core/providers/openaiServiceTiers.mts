// ─── Endpoints ───────────────────────────────────────────────────────────────
// OpenAI terminates TLS and runs inference inside the selected region on the
// prefixed domains. For a GDPR product the EU one is the interesting part: it
// keeps prompt content out of US processing entirely, which is a different and
// stronger claim than "we have a DPA".
export const OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const OPENAI_EU_BASE_URL = 'https://eu.api.openai.com/v1';

/** Is this base URL an OpenAI regional-processing endpoint in the EU? */
export function isEuResidencyUrl(url?: string | null): boolean {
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
export const MODEL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
    'gpt-5.6': 'gpt-5.6-sol',
    'gpt-6': 'gpt-6-astra',
    'gpt-6.1': 'gpt-6.1-sol',
});

// Fast and Ultrafast guides document different data-residency limits per model.
// Keep this an opt-in list: a known family, guessed capability or proxy does
// not establish support for a service tier.
const FAST_MODELS = new Set([
    'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol',
    'gpt-6.1-terra', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-sol',
]);
const ULTRAFAST_MODELS = new Set(['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-astra']);
const EU_FAST_MODELS = new Set([
    'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna',
]);

export function openAIBaseUrl(baseUrl?: string | null, euResidency?: boolean): string {
    const url = baseUrl || OPENAI_BASE_URL;
    return euResidency && !isEuResidencyUrl(url) ? OPENAI_EU_BASE_URL : url;
}

type ServiceTier = 'default' | 'fast' | 'ultrafast';

function nativeEndpoint(baseUrl?: string | null): URL | undefined {
    let url;
    try { url = new URL(openAIBaseUrl(baseUrl)); } catch { return; }
    if (url.username || url.password || url.search || url.hash || !/^\/v1\/?$/.test(url.pathname)) return;
    if (url.origin === 'https://api.openai.com' || url.origin === 'https://eu.api.openai.com') return url;
}

/** Request values supported by this model on the native endpoint. */
export function openAIServiceTiers(modelId?: string | null, baseUrl?: string | null): ServiceTier[] {
    if (typeof modelId !== 'string' || modelId.includes('/')) return [];
    const url = nativeEndpoint(baseUrl);
    if (!url) return [];

    const undated = modelId.trim().toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/, '');
    const id = MODEL_ALIASES[undated] || undated;
    const eu = isEuResidencyUrl(url.href);
    if (!FAST_MODELS.has(id) || (eu && !EU_FAST_MODELS.has(id))) return [];
    return ULTRAFAST_MODELS.has(id) && (!eu || id === 'gpt-6.1-sol')
        ? ['default', 'fast', 'ultrafast']
        : ['default', 'fast'];
}

type ServiceTierRequest = { model: string; service_tier?: string };
type ServiceTierOptions = { baseUrl?: string | null; euResidency?: boolean; serviceTier?: string };

export function applyServiceTier(
    params: ServiceTierRequest, model: string, options: ServiceTierOptions,
    provider: string, api: 'responses' | 'completions',
): void {
    delete params.service_tier;
    const tier = options.serviceTier;
    if (!tier || provider !== 'openai' || params.model !== model) return;
    const baseUrl = openAIBaseUrl(options.baseUrl, options.euResidency);
    if (!openAIServiceTiers(model, baseUrl).some(candidate => candidate === tier)) return;
    if (tier === 'ultrafast' && api === 'completions') {
        throw new Error('OpenAI Ultrafast requires the Responses API.');
    }
    params.service_tier = tier;
}

type ListedModel = { id: string; name: string; serviceTiers?: ServiceTier[] };

export async function listModelsWithServiceTiers(
    entries: AsyncIterable<{ id: string }>, effectiveUrl: string,
): Promise<ListedModel[]> {
    const models: ListedModel[] = [];
    for await (const { id } of entries) {
        const serviceTiers = openAIServiceTiers(id, effectiveUrl);
        models.push(serviceTiers.length ? { id, name: id, serviceTiers } : { id, name: id });
    }
    return models;
}
