/**
 * What the speed tiers ask an open-weight model for, and what the hosted
 * open-weight catalogs (Scaleway, IONOS) say about the ids they serve.
 *
 * Qwen3 hybrids, GLM, DeepSeek-V3.x, Gemma 4 and Nemotron hybrids only switch
 * thinking on or off ('onoff' below, keyed by the family table of ./localModels.js), so
 * 'low' and 'medium' are both full thinking there and the only cheap level is
 * off, the same argument as the Mistral switch
 * (mistralModels.cheapestMistralEffort). A 'graded' family (gpt-oss) really
 * spends less on 'low'. A family without the flag (DeepSeek-R1, QwQ: always
 * thinking) gets nothing and keeps the caller's default.
 *
 * The catalog hosts answer only for the ids their registries say they serve
 * (registered on discovery and resolution), so a self-hosted model with the
 * same id is never described by a host's catalog.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Described = { reasoning: boolean; context: number | null };
type CatalogModule = {
    isServed(id: string): boolean;
    describe(id: string): Described;
    effortsOf(id: string): readonly string[] | null | undefined;
    fallbackEfforts: readonly string[] | null;
};

function scaleway(): CatalogModule {
    const m = nodeRequire('./scalewayModels');
    return {
        isServed: m.isScalewayServedModel,
        describe: m.describeScalewayModel,
        effortsOf: (id: string) => m.getScalewayModel(id)?.effort ?? (m.getScalewayModel(id) ? null : undefined),
        // The adapter forwards only the standard vocabulary for an id the
        // catalog does not know yet.
        fallbackEfforts: ['none', 'low', 'medium', 'high'],
    };
}

function ionos(): CatalogModule {
    const m = nodeRequire('./ionosModels');
    return {
        isServed: m.isIonosServedModel,
        describe: m.describeIonosModel,
        effortsOf: (id: string) => m.getIonosModel(id)?.effort ?? null,
        // IONOS forwards an effort only where its catalog documents one.
        fallbackEfforts: null,
    };
}

// Keyed by the family names of the table in ./localModels.js.
const THINKING_SWITCH: Record<string, 'onoff' | 'graded'> = {
    'Qwen3': 'onoff',
    'Qwen3-VL': 'onoff',
    'DeepSeek-V3': 'onoff',
    'GLM': 'onoff',
    'Gemma 4': 'onoff',
    'Nemotron': 'onoff',
    'gpt-oss': 'graded',
};

function thinkingSwitch(modelId: string): 'onoff' | 'graded' | null {
    const { family } = nodeRequire('./localModels').describeLocalModel(modelId) as { family: string | null };
    return (family && THINKING_SWITCH[family]) || null;
}

/**
 * The cheapest effort a speed tier should ask an open-weight model for, or
 * null when the family gives no cheap level. With `allowed` (a host's
 * vocabulary) the answer is always a value from that list.
 */
export function cheapestOpenWeightEffort(modelId: string, allowed: readonly string[] | null = null): string | null {
    const family = thinkingSwitch(modelId);
    if (allowed) {
        if (!allowed.length) return null;
        // A graded family spends least on its lowest real level.
        if (family === 'graded') return allowed.find(e => e !== 'none') || null;
        // Otherwise the cheapest the host offers: off where it has an off
        // switch, else its lowest level (gpt-oss on Scaleway has no off).
        return allowed.includes('none') ? 'none' : allowed[0];
    }
    if (family === 'graded') return 'low';
    if (family === 'onoff') return 'none';
    return null;
}

function servingCatalog(modelId: string): CatalogModule | null {
    for (const host of [scaleway(), ionos()]) {
        if (host.isServed(modelId)) return host;
    }
    return null;
}

/**
 * What a catalog host serving `modelId` says about it, or null when no
 * catalog host serves it: whether it reasons, its context window, and the
 * cheapest effort a speed tier should send (always from its vocabulary).
 */
export function hostedOpenWeight(modelId: string): { reasoning: boolean; context: number | null; cheapestEffort: string | null } | null {
    if (!modelId) return null;
    const host = servingCatalog(modelId);
    if (!host) return null;
    const described = host.describe(modelId);
    const efforts = host.effortsOf(modelId);
    const allowed = efforts === undefined ? (described.reasoning ? host.fallbackEfforts : null) : efforts;
    return {
        reasoning: described.reasoning,
        context: described.context || null,
        cheapestEffort: allowed ? cheapestOpenWeightEffort(modelId, allowed) : null,
    };
}
