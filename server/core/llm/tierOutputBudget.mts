/**
 * tierOutputBudget.mts: the output cap (and temperature) of a call that runs on
 * a model tier, as the admin set that tier.
 *
 * Several callers run on a tier without going through the chat runtime (Cowork
 * turns, scheduled runs, notebook generation). They used the built-in
 * TIER_DEFAULTS, so a cap the admin raised in the dashboard did nothing there.
 * This reads the tier through getTierConfig (admin value over default, 0 is the
 * model's maximum), falls back to the default when the tier cannot be read, and
 * holds the result to the model's own ceiling, raised to `floor` first
 * (./outputBudget.mts).
 *
 * The resolver is injectable: a caller hands in the modelResolver it already
 * holds, and a test hands in a fake.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const { outputBudget } = nodeRequire('./outputBudget.mts') as typeof import('./outputBudget.mts');
const log = nodeRequire('../../telemetry/log') as { warn(msg: string): void };

interface TierValues { maxTokens?: number; temperature?: number }

export interface TierResolver {
    getTierConfig?: (tierName: string, who: { userOrgId: string | null; userId: string | null }) => Promise<TierValues | null | undefined>;
    TIER_DEFAULTS?: Record<string, TierValues | undefined>;
}

export interface TierBudgetInput {
    tierName: string | null | undefined;
    /** The tier to use when `tierName` is empty or names no built-in or custom tier. */
    unknownTierAs?: string;
    modelId: string | null | undefined;
    userOrgId?: string | null;
    userId?: string | null;
    /** The least this call needs; still bounded by the model's ceiling. */
    floor?: number;
    resolver?: TierResolver;
}

/** The cap when neither the tier nor its default names one. */
const FALLBACK_MAX_TOKENS = 16384;

/** The tier a call runs on: the asked one when it is a built-in or custom tier, else `unknownTierAs`. */
function tierToUse(asked: string | null | undefined, unknownTierAs: string, defaults: Record<string, TierValues | undefined>): string {
    if (!asked) return unknownTierAs;
    return defaults[asked] || asked.startsWith('custom:') ? asked : unknownTierAs;
}

/** The tier as the admin set it, or null when it cannot be read. */
async function readTier(r: TierResolver, tierName: string, who: { userOrgId: string | null; userId: string | null }): Promise<TierValues | null> {
    if (typeof r.getTierConfig !== 'function') return null;
    try {
        return (await r.getTierConfig(tierName, who)) ?? null;
    } catch (e) {
        log.warn(`[tierOutputBudget] tier ${tierName} unreadable, its default cap applies: ${(e as Error).message}`);
        return null;
    }
}

/** The tier's output cap and temperature for one call on `modelId`. Never throws on an unreadable tier. */
export async function tierOutputBudget({ tierName: asked, unknownTierAs = 'fast', modelId, userOrgId = null, userId = null, floor = 0, resolver }: TierBudgetInput): Promise<{ maxTokens: number; temperature?: number }> {
    const r: TierResolver = resolver ?? (nodeRequire('./modelResolver') as TierResolver);
    const defaults = r.TIER_DEFAULTS ?? {};
    const tierName = tierToUse(asked, unknownTierAs, defaults);
    const base: TierValues = defaults[tierName] ?? defaults.fast ?? {};
    const got = await readTier(r, tierName, { userOrgId, userId });
    const values = got ? { ...base, ...got } : base;
    const maxTokens = outputBudget(modelId, values.maxTokens ?? FALLBACK_MAX_TOKENS, { floor, fromDefault: !got });
    return { maxTokens, temperature: values.temperature };
}
