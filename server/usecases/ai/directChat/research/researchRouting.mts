/**
 * Which role models an Investigate run may route to, next to the turn's own model (researchModels.mts).
 *
 * The turn's input gates (Privacy Shield, DLP scan, attachment scan) ran once, for the turn's own model: a scan
 * scoped to external providers skips a local model and leaves the text untokenised, and attachment intake builds
 * image parts only for a model that reads images. A role model therefore never takes the text further than the
 * turn's own model would:
 *
 *   - the turn's model is not external (core/providers/classification, with the org's allow-listed hosts):
 *     no external role model;
 *   - EU mode is on and the turn's tier has an EU model: only tiers with an EU model of their own
 *     (core/llm/modelResolver applies the EU override per tier, so a tier without one is not EU-routed);
 *   - the turn holds image parts: only models whose adapter reads images.
 *
 * When the facts cannot be read, nothing but the turn's own model is used (resolveRoleModel's fallback).
 */

import { createRequire } from 'node:module';
import type { ResearchRun, ResearchTurn, TurnMessage } from './researchRun.mts';
import type { RoleModel } from './researchModels.mts';

const nodeRequire = createRequire(import.meta.url);

type TierMap = Record<string, { modelId?: unknown } | undefined>;

export interface RoutingFacts {
    /** True when a provider config sends outside the organisation. */
    isExternal(config: unknown): boolean;
    /** The EU tier map when EU mode is on for the turn, else null. */
    euTiers: TierMap | null;
    /** The turn's messages carry image parts. */
    needsVision: boolean;
}

export interface RoutingGuard {
    /** A role model on `storedKey` (the key its model is stored under in the tier map) may be used. */
    allows(storedKey: string, model: Pick<RoleModel, 'modelId' | 'config' | 'adapter'>): boolean;
}

const IMAGE_PARTS: ReadonlySet<string> = new Set(['image_url', 'image', 'input_image']);

/** The messages hold an image part (attachment intake, a hydrated image from history). */
export function holdsImages(messages: readonly TurnMessage[]): boolean {
    return messages.some((m) => Array.isArray(m.content)
        && m.content.some((p: unknown) => Boolean(p) && typeof p === 'object' && IMAGE_PARTS.has(String((p as { type?: unknown }).type))));
}

function readsImages(model: Pick<RoleModel, 'modelId' | 'adapter'>): boolean {
    const adapter = model.adapter as { supportsVision?: (modelId: string) => boolean } | null | undefined;
    try {
        return adapter?.supportsVision?.(model.modelId) === true;
    } catch {
        return false;
    }
}

const hasModel = (map: TierMap | null, key: string): boolean => {
    const id = map?.[key]?.modelId;
    return typeof id === 'string' && id !== '';
};

/** The rules for one run; `ownStoredKeys` are the keys the turn's own tier may be stored under. */
export function makeRoutingGuard(run: Pick<ResearchRun, 'turnModel'>, facts: RoutingFacts, ownStoredKeys: readonly string[]): RoutingGuard {
    const ownExternal = facts.isExternal(run.turnModel.config);
    const ownEu = facts.euTiers !== null && ownStoredKeys.some((k) => hasModel(facts.euTiers, k));
    return {
        allows(storedKey, model) {
            if (!ownExternal && facts.isExternal(model.config)) return false;
            if (ownEu && !hasModel(facts.euTiers, storedKey)) return false;
            if (facts.needsVision && !readsImages(model)) return false;
            return true;
        },
    };
}

interface Classification { classifyProvider: (config: unknown, hosts: string[]) => { isExternal: boolean } }
interface Resolver { isEUModeActive: (a: { userOrgId?: unknown; userId?: unknown }) => Promise<{ isEU: boolean }> }
interface ConfigStore { getConfig: (key: string) => Promise<unknown> }

function allowlistedHosts(turn: ResearchTurn): string[] {
    const hosts = (turn.orgShield as { dlpAllowlistedHosts?: unknown } | null | undefined)?.dlpAllowlistedHosts;
    return Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string') : [];
}

/** The facts of a live turn: the provider classification with the org's hosts, EU mode and its tier map, images. */
export async function loadRoutingFacts(turn: ResearchTurn): Promise<RoutingFacts> {
    const { classifyProvider } = nodeRequire('../../../../core/providers/classification') as Classification;
    const { isEUModeActive } = nodeRequire('../../../../core/llm/modelResolver') as Resolver;
    const configStore = nodeRequire('../../../../stores/configStore') as ConfigStore;
    const hosts = allowlistedHosts(turn);
    const { isEU } = await isEUModeActive({ userOrgId: turn.userOrgForTiers ?? null, userId: turn.userId });
    const eu = isEU ? await configStore.getConfig('chat_model_tiers_eu') : null;
    return {
        isExternal: (config) => classifyProvider((config && typeof config === 'object' ? config : {}), hosts).isExternal,
        euTiers: isEU ? ((eu && typeof eu === 'object' ? eu : {}) as TierMap) : null,
        needsVision: holdsImages(turn.messages),
    };
}
