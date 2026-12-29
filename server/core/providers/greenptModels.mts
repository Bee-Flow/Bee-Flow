/** GreenPT EU publishes EUR per million tokens at the same origin as inference.
 * Keep prices out of every bare-id registry: a self-hosted copy can have the
 * very same id. The Hub stores one string per choice, so qualify it there. */
export const GREENPT_BASE_URL = 'https://api.greenpt.ai/v1';
export const GREENPT_DEFAULT_ID = 'greenpt-default';
const PREFIX = 'greenpt/';

export function isGreenptSelection(id: unknown): boolean {
    return typeof id === 'string' && id.startsWith(PREFIX);
}

export function greenptSelection(id: string): string {
    return id && !isGreenptSelection(id) ? PREFIX + id : id;
}

export function greenptModelId(id: string): string {
    return isGreenptSelection(id) ? id.slice(PREFIX.length) : id;
}

/** Callers that normally retry on another provider must stop on this error. */
export class GreenptUnavailableError extends Error {
    constructor(model: string) {
        super(`Model "${greenptModelId(model)}" is unavailable on GreenPT EU.`);
    }
}

type Rates = { input: number; output: number; cacheRead: number };
type Offering = { id: string; greenptPrice?: Rates | null; maxOutput?: number | null };
type FeedRow = {
    id?: string;
    type?: string;
    contextWindowTokens?: number;
    maxOutputTokens?: number;
    pricing?: { promptToken?: number; completionToken?: number; cachedPromptToken?: number };
};

const registry = new Map<string, Offering>();
const validRate = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1_000_000;
const limit = (n?: number) => n && Number.isSafeInteger(n) && n > 0 ? n : null;

function readPrice(row?: FeedRow): Rates | null {
    const { promptToken: input, completionToken: output, cachedPromptToken: cacheRead = input } = row?.pricing ?? {};
    // Without a published cache discount GreenPT charges the normal input rate.
    return validRate(input) && validRate(output) && validRate(cacheRead) ? { input, output, cacheRead } : null;
}

/** Only /models grants availability. /pricing also includes non-chat services. */
export function priceGreenptModels<T extends { id: string }>(models: T[], feed: unknown) {
    const rows = (feed as { data?: FeedRow[] } | null)?.data;
    const byId = new Map<string, FeedRow>();
    if (Array.isArray(rows)) {
        for (const row of rows) if (typeof row?.id === 'string') byId.set(row.id, row);
    }
    const offered = models.flatMap(model => {
        const row = byId.get(model.id);
        if (row?.type && row.type !== 'LLM') return [];
        return [{
            ...model, greenptPrice: readPrice(row),
            context: limit(row?.contextWindowTokens), maxOutput: limit(row?.maxOutputTokens),
        }];
    });
    registerGreenptModels(offered);
    return offered;
}

/** Also called on a warm Redis hit, where this process never saw /pricing. */
export function registerGreenptModels(models: Offering[]) {
    for (const { id, greenptPrice, maxOutput } of models) {
        if (!id) continue;
        registry.set(id, { id, greenptPrice, maxOutput });
        if (registry.size > 1000) registry.delete(registry.keys().next().value!);
    }
}

export function getGreenptPrice(model: string) {
    return registry.get(greenptModelId(model))?.greenptPrice ?? null;
}

export function clampGreenptTokens(model: string, requested: unknown) {
    const n = Number(requested);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    return Math.min(n, registry.get(greenptModelId(model))?.maxOutput ?? n);
}
