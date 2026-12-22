/**
 * A model round and, optionally, the short design request share one Studio
 * turn. Keep billing's provider-shaped counts intact. For the progress view
 * compute a comparable input count and distinguish a measured zero from a
 * provider that didn't send cache statistics.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
type Usage = {
    prompt_tokens: number;
    completion_tokens: number;
    prompt_includes_cache: boolean;
    cached_tokens: number;
    cache_creation_tokens: number;
    provider_type?: string;
};
const { cacheReadReported, normalizeUsage, trackUsageTotals } = nodeRequire('../../../core/providers/usageNormalizer') as {
    cacheReadReported: (raw: unknown) => boolean;
    normalizeUsage: (provider: string | undefined, usage: unknown) => Usage | null;
    trackUsageTotals: (totals: object, usage: unknown, provider?: string) => void;
};

export type ModelUsage = {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    createdTokens: number;
    observedInput: number;
    observedRounds: number;
    rounds: number;
};

type Meter = { modelUsage: ModelUsage; estimatedCost?: number };
const meters = new WeakMap<object, Meter>();

const EMPTY: ModelUsage = {
    inputTokens: 0, outputTokens: 0, cachedTokens: 0, createdTokens: 0,
    observedInput: 0, observedRounds: 0, rounds: 0,
};

export function addUsage(a: ModelUsage = EMPTY, b: ModelUsage = EMPTY): ModelUsage {
    return {
        inputTokens: a.inputTokens + b.inputTokens,
        outputTokens: a.outputTokens + b.outputTokens,
        cachedTokens: a.cachedTokens + b.cachedTokens,
        createdTokens: a.createdTokens + b.createdTokens,
        observedInput: a.observedInput + b.observedInput,
        observedRounds: a.observedRounds + b.observedRounds,
        rounds: a.rounds + b.rounds,
    };
}

// Claude reports the uncached remainder. Most providers include cache
// reads in prompt_tokens. Clamp inconsistent telemetry for display only.
function counts(u: Usage, reported: boolean): ModelUsage {
    const createdTokens = u.cache_creation_tokens;
    const inputTokens = u.prompt_tokens + (u.prompt_includes_cache ? 0 : createdTokens + u.cached_tokens);
    return {
        inputTokens, outputTokens: u.completion_tokens, createdTokens,
        cachedTokens: Math.min(inputTokens, u.cached_tokens),
        observedInput: reported ? inputTokens : 0,
        observedRounds: reported ? 1 : 0, rounds: 1,
    };
}

// Rate each round separately, including its provider, service tier, cache
// reads and short/long writes. A missing price falls back to RunBudget's
// existing estimate. This never writes an additional billing row.
function estimate(u: Usage, model: string, provider?: string): number | undefined {
    try {
        const { rateUsage } = nodeRequire('../../../core/llm/modelCosts') as typeof import('../../../core/llm/modelCosts.js');
        const { cost } = rateUsage({ ...u, model, provider_type: u.provider_type ?? provider });
        return Number.isFinite(cost) && cost >= 0 ? cost : undefined;
    } catch { return undefined; }
}

export function noteModelUsage(totals: object, raw: unknown, model: string, provider?: string): Meter {
    const prior = meters.get(totals);
    const u = normalizeUsage(provider, raw);
    if (!u) return prior ?? { modelUsage: addUsage() };
    trackUsageTotals(totals, raw, provider);
    const current = counts(u, cacheReadReported(u));
    const cost = estimate(u, model, provider);
    const knownPrice = cost !== undefined && (!prior || prior.estimatedCost !== undefined);
    const result = {
        modelUsage: addUsage(prior?.modelUsage, current),
        ...(knownPrice ? { estimatedCost: (prior?.estimatedCost ?? 0) + cost } : {}),
    };
    meters.set(totals, result);
    return result;
}

const TIMINGS = [
    'cache_n', 'prompt_n', 'prompt_ms', 'prompt_per_token_ms', 'prompt_per_second',
    'predicted_n', 'predicted_ms', 'predicted_per_token_ms', 'predicted_per_second',
];

/** The chat uses these numbers for throughput and per-round progress.
 * Provider extensions, request identifiers and reasoning stay server-side. */
export function publicRoundUsage(raw: unknown, provider?: string) {
    const u = normalizeUsage(provider, raw);
    if (!u) return {};
    const fields = (raw as Record<string, unknown>).timings;
    const timings: Record<string, number> = {};
    if (fields && typeof fields === 'object') {
        for (const key of TIMINGS) {
            const n = (fields as Record<string, unknown>)[key];
            if (typeof n === 'number' && Number.isFinite(n) && n >= 0) timings[key] = n;
        }
    }
    return {
        prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens,
        ...(cacheReadReported(u) && { cached_tokens: u.cached_tokens }),
        ...(Object.keys(timings).length && { timings }),
    };
}
