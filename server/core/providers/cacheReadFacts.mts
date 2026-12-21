/**
 * Usage JSON has a legacy zero default even when the provider sent no
 * cache reading. Keep that distinction in memory across the adapter's
 * normalisation and copies. This never changes the public JSON shape.
 */
const reported = new WeakMap<object, boolean>();

type Fields = Record<string, unknown>;
const object = (v: unknown): v is Fields => !!v && typeof v === 'object';
const reading = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function cacheReadReported(usage: unknown): boolean {
    if (!object(usage)) return false;
    return (reading(usage.cached_tokens) && usage.cached_tokens > 0) || reported.get(usage) === true;
}

type Raw = Fields & {
    input_tokens_details?: { cached_tokens?: unknown };
    prompt_tokens_details?: { cached_tokens?: unknown };
    promptTokensDetails?: { cachedTokens?: unknown };
};

function hasReading(raw: Raw, gemini: boolean): boolean {
    if (reported.has(raw)) return cacheReadReported(raw);
    if (gemini) return reading(raw.cachedContentTokenCount) || reading(raw.cached_content_token_count);
    return [
        raw.input_tokens_details?.cached_tokens,
        raw.prompt_tokens_details?.cached_tokens,
        raw.promptTokensDetails?.cachedTokens,
        raw.cache_read_input_tokens,
        raw.num_cached_tokens, raw.numCachedTokens, raw.cached_tokens, raw.cachedTokens,
    ].some(reading);
}

export function recordCacheRead<T extends object>(target: T, raw: Raw, gemini: boolean): T {
    reported.set(target, hasReading(raw, gemini));
    return target;
}

/** Carry an earlier observation through an internal copy or a later usage chunk. */
export function inheritCacheReadReported<T extends object>(target: T, source: unknown): T {
    // A compatible adapter may pass a provider-shaped counter through
    // directly. Read it on the source, before a copy can acquire a legacy
    // zero default. The target may already hold an earlier stream reading.
    const seen = object(source) && hasReading(source, 'promptTokenCount' in source || 'prompt_token_count' in source);
    reported.set(target, cacheReadReported(target) || seen);
    return target;
}

/** llama.cpp can report reuse in timings.cache_n after the usage block. */
export function withLocalCacheRead<T extends Fields>(target: T, usage: unknown, measured: unknown): T {
    if (object(usage) && !usage.cached_tokens && reading(measured)) {
        const result = { ...target, cached_tokens: Math.floor(measured) };
        reported.set(result, true);
        return result;
    }
    return inheritCacheReadReported(target, usage);
}
