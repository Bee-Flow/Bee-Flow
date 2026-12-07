/**
 * tierStickiness.mts: an `auto` conversation keeps its tier.
 *
 * `auto` used to be decided again on every turn from the last message alone, so
 * "short question, long paste, short follow-up" ran on fast, then thinking, then
 * fast. Each change of model is a cold prompt cache: the provider keeps a cache
 * per model, so the whole prefix (system prompt, tools, history) is written
 * again at the write price (1.25x or 2x input on Claude) instead of read at
 * 0.1x, and the first token comes later. A short "yes, do it" after a plan also
 * ran on the weakest model with its small output ceiling.
 *
 * The policy, as a pure function of what the caller knows:
 *
 *   - No earlier turn (or its tier is not offered now): the classifier decides.
 *   - Images in the history and the earlier tier is the picture tier: hold it,
 *     unless the classifier's pick can also see images.
 *   - A move UP (fast < thinking < deep_thinking), or to or from a tier with no
 *     rank (writer, standard, vision, ...), happens on a confident verdict only.
 *     Every verdict counts as confident except a classify-service score under
 *     AUTO_TIER_ESCALATE_MIN.
 *   - A move DOWN happens only when the cache has nothing to lose: the earlier
 *     prefix was under the model's cache minimum, the context was just
 *     compacted, or the conversation was idle longer than
 *     AUTO_TIER_DOWNGRADE_IDLE_MS (the 5-minute cache lifetime by default).
 *     On a self-hosted runtime there is no move down at all: another model there
 *     can mean an unload and a load.
 *   - Anything else holds the earlier tier.
 *
 * The earlier turn comes from the usage log (stores/usage: the tier each chat
 * turn ran on is recorded with it), read by the caller's own user id, so a
 * conversation id from someone else gives nothing.
 *
 * AUTO_TIER_STICKY=0 switches all of this off: `auto` is per turn again.
 */

import { createRequire } from 'node:module';
import { envInt, envNumber } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

/** Ranked tiers: a move between two of them is up or down. Legacy keys rank as their modern twins. */
const RANK: Readonly<Record<string, number>> = Object.freeze({
    fast: 0, thinking: 1, smart: 1, deep_thinking: 2, pro: 2,
});

/** The tiers an attached picture forces (routes/ai/directChat/turnSetup.js). */
export const VISION_TIERS: readonly string[] = Object.freeze(['vision', 'smart']);

/** Below this many prompt tokens a model's cache holds nothing worth keeping, when the model does not say. */
export const DEFAULT_CACHE_MIN_TOKENS = 1024;

export interface StickySettings {
    /** false: every turn is classified on its own. */
    sticky: boolean;
    /** Idle time after which a move down is allowed (ms); 0 = never on idleness. */
    downgradeIdleMs: number;
    /** The classify-service score a move up needs. */
    escalateMin: number;
}

/** The settings as the environment gives them now. */
export function stickySettings(): StickySettings {
    return {
        sticky: envInt('AUTO_TIER_STICKY', 1, { min: 0, max: 1 }) === 1,
        downgradeIdleMs: envInt('AUTO_TIER_DOWNGRADE_IDLE_MS', 300_000, { min: 0 }),
        escalateMin: envNumber('AUTO_TIER_ESCALATE_MIN', 0.6, { min: 0, max: 1 }),
    };
}

export interface PreviousTurnTier {
    tier: string;
    model?: string | null;
    /** When the earlier turn ended (epoch ms). */
    at: number;
    /** The prompt the earlier turn sent, cached part included, when known. */
    prefixTokens?: number | null;
}

export interface ClassifiedTier {
    tier: string;
    method: string;
    /** The classify-service score, when that stage decided. */
    score?: number | null;
}

export interface StickyInput {
    previous: PreviousTurnTier | null | undefined;
    classified: ClassifiedTier;
    /** The tiers this turn may land on (configured, allowed, eligible for auto). */
    pool: readonly string[];
    now: number;
    settings: StickySettings;
    cacheMinTokens?: number;
    imagesInHistory?: boolean;
    /** The classifier's pick can see images. */
    classifiedSeesImages?: boolean;
    providerIsLocal?: boolean;
    /** The context was just compacted or folded: the cache is new either way. */
    compacted?: boolean;
}

export type StickyReason =
    | 'off' | 'first-turn' | 'previous-not-offered' | 'same' | 'images-in-history'
    | 'escalate' | 'switch' | 'not-confident'
    | 'local-runtime' | 'small-prefix' | 'compacted' | 'cache-cold' | 'cache-warm';

export interface StickyDecision {
    tier: string;
    /** The earlier tier was kept over the classifier's pick. */
    held: boolean;
    reason: StickyReason;
}

/** Whether `to` is a move down from `from`: to fast from anything else, or down the ranked ladder. */
export function isDowngrade(from: string, to: string): boolean {
    if (from === to) return false;
    if (to === 'fast') return true;
    const a = RANK[from];
    const b = RANK[to];
    return a !== undefined && b !== undefined && b < a;
}

/**
 * The whole prompt of one call from its normalised usage: Anthropic reports the
 * uncached remainder in prompt_tokens, OpenAI and Gemini include the cached
 * part (`prompt_includes_cache`). 0 without usage.
 */
export function promptPrefixTokens(usage: {
    prompt_tokens?: number | null, cached_tokens?: number | null, cache_creation_tokens?: number | null, prompt_includes_cache?: boolean | null,
} | null | undefined): number {
    if (!usage) return 0;
    const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    return usage.prompt_includes_cache
        ? n(usage.prompt_tokens) + n(usage.cache_creation_tokens)
        : n(usage.prompt_tokens) + n(usage.cached_tokens) + n(usage.cache_creation_tokens);
}

/** A verdict confident enough to change tier upward or sideways. */
export function isConfidentVerdict(classified: ClassifiedTier, escalateMin: number): boolean {
    if (classified.method !== 'classifier') return true;
    return typeof classified.score !== 'number' || classified.score >= escalateMin;
}

function keep(previous: PreviousTurnTier, reason: StickyReason): StickyDecision {
    return { tier: previous.tier, held: true, reason };
}

function take(classified: ClassifiedTier, reason: StickyReason): StickyDecision {
    return { tier: classified.tier, held: false, reason };
}

function downgradeDecision(input: StickyInput, previous: PreviousTurnTier): StickyDecision {
    const { classified, settings, now } = input;
    if (input.providerIsLocal) return keep(previous, 'local-runtime');
    const cacheMin = input.cacheMinTokens ?? DEFAULT_CACHE_MIN_TOKENS;
    if (typeof previous.prefixTokens === 'number' && previous.prefixTokens < cacheMin) return take(classified, 'small-prefix');
    if (input.compacted) return take(classified, 'compacted');
    if (settings.downgradeIdleMs > 0 && now - previous.at > settings.downgradeIdleMs) return take(classified, 'cache-cold');
    return keep(previous, 'cache-warm');
}

/** The tier this turn runs on, given the classifier's pick and the conversation's earlier turn. */
export function decideTier(input: StickyInput): StickyDecision {
    const { previous, classified, settings, pool } = input;
    if (!settings.sticky) return take(classified, 'off');
    if (!previous) return take(classified, 'first-turn');
    if (!pool.includes(previous.tier)) return take(classified, 'previous-not-offered');
    if (previous.tier === classified.tier) return take(classified, 'same');
    if (input.imagesInHistory && VISION_TIERS.includes(previous.tier) && !input.classifiedSeesImages) {
        return keep(previous, 'images-in-history');
    }
    if (isDowngrade(previous.tier, classified.tier)) return downgradeDecision(input, previous);
    if (!isConfidentVerdict(classified, settings.escalateMin)) return keep(previous, 'not-confident');
    const up = RANK[previous.tier] !== undefined && RANK[classified.tier] !== undefined;
    return take(classified, up ? 'escalate' : 'switch');
}

/** How a turn's tier was chosen, from the model setting it resolved: `tier:auto` and a non-tier model go through `auto`. */
export function autoTierSource(agentModel: string | null | undefined): 'auto' | 'explicit' {
    return !agentModel || !agentModel.startsWith('tier:') || agentModel === 'tier:auto' ? 'auto' : 'explicit';
}

export interface TurnTier {
    /** The tier key, or null when no tier produced the model. */
    tierKey: string | null;
    source: 'auto' | 'explicit';
}

/** The usage-row fields of a turn's tier (stores/usage: model_tier, tier_source); nothing without a tier. */
export function usageTierFields(turnTier: TurnTier | null | undefined): { model_tier?: string, tier_source?: 'auto' | 'explicit' } {
    return turnTier && turnTier.tierKey ? { model_tier: turnTier.tierKey, tier_source: turnTier.source } : {};
}

// ── The conversation's earlier turn, and the decision with real lookups ──────

export interface StickyDeps {
    lastTurnTier?: (args: { conversationId: string, userId: string }) => Promise<PreviousTurnTier | null>;
    isLocalModel?: (modelId: string) => Promise<boolean>;
    modelAcceptsImages?: (modelId: string) => Promise<boolean>;
    cacheMinTokensFor?: (modelId: string) => number;
    now?: () => number;
    settings?: StickySettings;
}

/** The earlier turn of a conversation, or null (no id, no user, sticky off, or a failed read). */
export async function previousTurnTier(
    { conversationId, userId }: { conversationId?: string | null, userId?: string | null },
    deps: StickyDeps = {},
): Promise<PreviousTurnTier | null> {
    const settings = deps.settings || stickySettings();
    if (!settings.sticky || !conversationId || !userId) return null;
    const read = deps.lastTurnTier
        || ((args: { conversationId: string, userId: string }) => nodeRequire('../../stores/usageStore').getLastTurnTier(args));
    try {
        return await read({ conversationId, userId });
    } catch {
        return null;
    }
}

/** The cache minimum of a model: Claude's catalogue states it; others get the default. */
export function cacheMinTokensFor(modelId: string | null | undefined): number {
    if (!modelId) return DEFAULT_CACHE_MIN_TOKENS;
    try {
        const claude = nodeRequire('../providers/claudeModels');
        if (claude.isClaudeModelId(modelId)) {
            const min = claude.describeClaudeModel(modelId)?.cacheMinTokens;
            if (typeof min === 'number' && min > 0) return min;
        }
    } catch { /* the default below */ }
    return DEFAULT_CACHE_MIN_TOKENS;
}

export interface StickyTierArgs {
    previous: PreviousTurnTier | null;
    classified: ClassifiedTier;
    /** The tier map of the pool: key -> { modelId }. */
    tiers: Record<string, { modelId?: string | null } | null | undefined>;
    compacted?: boolean;
}

interface LookedUp {
    cacheMinTokens: number;
    imagesInHistory: boolean;
    classifiedSeesImages: boolean;
    providerIsLocal: boolean;
}

/** The facts a change of tier needs. A lookup that fails counts as "no": never local, never sees images. */
async function lookUpFacts(previous: PreviousTurnTier, classified: ClassifiedTier, tiers: StickyTierArgs['tiers'], deps: StickyDeps): Promise<LookedUp> {
    const prevModel = previous.model || tiers[previous.tier]?.modelId || null;
    const classifiedModel = tiers[classified.tier]?.modelId || null;
    const imagesInHistory = VISION_TIERS.includes(previous.tier);
    const acceptsImages = deps.modelAcceptsImages || defaultAcceptsImages;
    const isLocal = deps.isLocalModel || defaultIsLocalModel;
    const [classifiedSeesImages, providerIsLocal] = await Promise.all([
        imagesInHistory && classifiedModel ? acceptsImages(classifiedModel).catch(() => false) : false,
        prevModel && isDowngrade(previous.tier, classified.tier) ? isLocal(prevModel).catch(() => false) : false,
    ]);
    const cacheMin = (deps.cacheMinTokensFor || cacheMinTokensFor)(prevModel || '');
    return { cacheMinTokens: cacheMin, imagesInHistory, classifiedSeesImages, providerIsLocal };
}

/** decideTier with the facts looked up: the earlier model's cache minimum and runtime, and whether the pick sees images. */
export async function stickyTier({ previous, classified, tiers, compacted = false }: StickyTierArgs, deps: StickyDeps = {}): Promise<StickyDecision> {
    const settings = deps.settings || stickySettings();
    const pool = Object.entries(tiers || {}).filter(([, t]) => !!t?.modelId).map(([k]) => k);
    const base = { previous, classified, pool, now: (deps.now || Date.now)(), settings, compacted };
    // Most turns are a first turn or stay on their tier: no lookups for those.
    if (!settings.sticky || !previous || !pool.includes(previous.tier) || previous.tier === classified.tier) return decideTier(base);
    return decideTier({ ...base, ...(await lookUpFacts(previous, classified, tiers, deps)) });
}

async function defaultAcceptsImages(modelId: string): Promise<boolean> {
    return nodeRequire('./modelVision.mts').modelAcceptsImages(modelId);
}

async function defaultIsLocalModel(modelId: string): Promise<boolean> {
    try {
        const provider = await nodeRequire('../aiAgent').getProviderForModel(modelId);
        return nodeRequire('../providers/localModels').isLocalProviderType(provider?.providerType);
    } catch {
        return false;
    }
}
