/**
 * Which model each role of an Investigate run uses: planner, gap check, researcher per step depth and writer per
 * plan complexity (the tier keys come from researchLimits.mts).
 *
 * A wanted tier walks DOWN a ladder until a step is usable:
 *
 *   deep_thinking -> thinking -> the turn's own model (the Investigate tier) -> fast
 *   thinking      -> the turn's own model -> fast
 *   fast          -> the turn's own model
 *   anything else -> itself -> the turn's own model -> fast
 *
 * A step is skipped when the person's groups do not allow that tier (core/llm/resolveTurnModel turnTierRefusal,
 * the group's Allowed tiers), or when the tier has no model configured in the turn's tier map (EU-aware, the map the
 * turn resolved its own model from). Never the silent "fast instead" substitution that hides a missing
 * configuration. A step is also skipped when its model would take the text further than the turn's own model
 * (researchRouting.mts: an external provider after a local turn, a non-EU tier in EU mode, no vision for images).
 * The turn's own model is always allowed: the person picked it. `pro` is the stored name of deep_thinking
 * (core/entitlements/tierAccess.js; the admin page and the composer use it), `smart` the old name of thinking. A
 * role model carries the key its model is stored under, so its options and its usage row are the ones a normal chat
 * on that tier has.
 *
 * Each wanted tier is resolved once per run. A role model carries the options a normal chat on that tier sends
 * (output cap, temperature, reasoning effort and summary: usecases/ai/directChat/chatOptions.js tierChatOptions).
 */

import { createRequire } from 'node:module';
import { GreenptUnavailableError, isGreenptSelection } from '../../../../core/providers/greenptModels.mts';
import type { ResearchRun, ResearchTurn } from './researchRun.mts';
import { loadRoutingFacts, makeRoutingGuard, type RoutingFacts, type RoutingGuard } from './researchRouting.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../../telemetry/log') as { debug: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };

export interface TierOptions {
    maxTokens: number; temperature?: number; serviceTier?: string; reasoningEffort?: string;
    reasoningSummary?: string | boolean; budgetTokens?: number;
}

export interface RoleModel {
    tier: string; modelId: string; adapter: unknown; config: unknown; apiKey: unknown; apiUrl: string;
    options: TierOptions | null;
}

interface Provider { config: unknown; adapter: unknown; apiKey: unknown; apiUrl: string }
export interface RoleModelDeps {
    turnTierRefusal: (a: { tier: string; userId: string }) => Promise<unknown>;
    resolveModelProvider: (modelId: string) => Promise<Provider>;
    /** The run's routing facts (researchRouting.mts); deps without it route freely (a test seam). */
    routingFacts?: (turn: ResearchTurn) => Promise<RoutingFacts>;
}

/** The turn's own model in a ladder. */
export const TURN_MODEL = '';

const ALIASES: Readonly<Record<string, string>> = Object.freeze({ pro: 'deep_thinking', smart: 'thinking' });
/** The keys a tier's model may be stored under in the tier map, the one the admin page writes first. */
const STORED_AS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    deep_thinking: ['pro', 'deep_thinking'], thinking: ['thinking', 'smart'],
});

/** The keys a tier may be stored under. */
export function storedKeys(tier: string): readonly string[] {
    return STORED_AS[canonicalTier(tier)] ?? [tier];
}

export function canonicalTier(tier: string): string {
    return ALIASES[tier] ?? tier;
}

/** The candidates for a wanted tier, best first; TURN_MODEL is the turn's own model. */
export function tierLadder(wanted: string): string[] {
    const tier = canonicalTier(wanted);
    if (tier === 'deep_thinking') return ['deep_thinking', 'thinking', TURN_MODEL, 'fast'];
    if (tier === 'thinking') return ['thinking', TURN_MODEL, 'fast'];
    if (tier === 'fast') return ['fast', TURN_MODEL];
    return [tier, TURN_MODEL, 'fast'];
}

type TierMap = Record<string, { modelId?: unknown } | undefined>;

/** The model configured for a tier, the key it is stored under and the stored entry. */
function configuredTier(tiers: unknown, tier: string): { key: string; modelId: string; settings: Record<string, unknown> } | null {
    const map = (tiers && typeof tiers === 'object' ? tiers : {}) as TierMap;
    for (const key of storedKeys(tier)) {
        const entry = map[key];
        if (entry && typeof entry.modelId === 'string' && entry.modelId) return { key, modelId: entry.modelId, settings: entry as Record<string, unknown> };
    }
    return null;
}

type TierChatOptions = (tierKey: string, settings: unknown, modelId: string, opts?: { requestReasoningEffort?: string | null }) => TierOptions;
function optionsFor(tierKey: string, settings: unknown, modelId: string): TierOptions {
    const { tierChatOptions } = nodeRequire('../chatOptions') as { tierChatOptions: TierChatOptions };
    return tierChatOptions(tierKey, settings, modelId);
}

function defaultDeps(): RoleModelDeps {
    const { turnTierRefusal } = nodeRequire('../../../../core/llm/resolveTurnModel') as { turnTierRefusal: RoleModelDeps['turnTierRefusal'] };
    const { resolveModelProvider } = nodeRequire('../stageModelSwap') as { resolveModelProvider: RoleModelDeps['resolveModelProvider'] };
    return { turnTierRefusal, resolveModelProvider, routingFacts: loadRoutingFacts };
}

const FREE: RoutingFacts = Object.freeze({ isExternal: () => false, euTiers: null, needsVision: false });
const guards = new WeakMap<ResearchRun, Promise<RoutingGuard>>();

/** The run's routing guard, built once; facts that cannot be read reject, and the role takes the turn's model. */
function routingGuard(turn: ResearchTurn, run: ResearchRun, deps: RoleModelDeps): Promise<RoutingGuard> {
    let guard = guards.get(run);
    if (!guard) {
        const facts = deps.routingFacts ? deps.routingFacts(turn) : Promise.resolve(FREE);
        guard = facts.then((f) => makeRoutingGuard(run, f, storedKeys(run.turnModel.tier)));
        guards.set(run, guard);
    }
    return guard;
}

/** The turn's own model with its tier's options. */
function turnModel(turn: ResearchTurn, run: ResearchRun): RoleModel {
    const own = run.turnModel;
    const settings = configuredTier(turn.tiers, own.tier)?.settings ?? null;
    return { ...own, options: own.options ?? optionsFor(own.tier, settings, own.modelId) };
}

async function tryTier(turn: ResearchTurn, run: ResearchRun, tier: string, deps: RoleModelDeps): Promise<RoleModel | null> {
    if (tier === TURN_MODEL) return turnModel(turn, run);
    if (await deps.turnTierRefusal({ tier, userId: turn.userId })) return null;
    const configured = configuredTier(turn.tiers, tier);
    if (!configured) return null;
    const { key, modelId } = configured;
    const options = optionsFor(key, configured.settings, modelId);
    if (modelId === run.turnModel.modelId) return { ...run.turnModel, tier: key, options };
    const guard = await routingGuard(turn, run, deps);
    let provider: Provider;
    try {
        provider = await deps.resolveModelProvider(modelId);
    } catch (e) {
        if (isGreenptSelection(modelId)) throw new GreenptUnavailableError(modelId);
        log.warn(`[Research] no provider for the ${key} tier model; trying the next tier: ${(e as Error).message}`);
        return null;
    }
    const model: RoleModel = { tier: key, modelId, ...provider, options };
    if (guard.allows(key, model)) return model;
    log.debug(`[Research] the ${key} tier model goes further than the turn's own model; trying the next tier`);
    return null;
}

async function walkLadder(turn: ResearchTurn, run: ResearchRun, wanted: string, deps: RoleModelDeps): Promise<RoleModel> {
    for (const tier of tierLadder(wanted)) {
        const model = await tryTier(turn, run, tier, deps);
        if (model) {
            log.debug(`[Research] wanted ${wanted}: using ${model.tier} (${model.modelId})`);
            return model;
        }
    }
    return turnModel(turn, run);
}

/** The model a role uses, resolved once per run for each wanted tier. */
export function resolveRoleModel(turn: ResearchTurn, run: ResearchRun, wanted: string, deps?: RoleModelDeps): Promise<RoleModel> {
    const key = canonicalTier(wanted);
    const cached = run.models.get(key);
    if (cached) return cached;
    const resolved = walkLadder(turn, run, key, deps ?? defaultDeps()).catch((e: unknown) => {
        if (e instanceof GreenptUnavailableError) throw e;
        log.warn(`[Research] model routing for ${key} failed; using the turn's model: ${(e as Error).message}`);
        return turnModel(turn, run);
    });
    run.models.set(key, resolved);
    return resolved;
}
