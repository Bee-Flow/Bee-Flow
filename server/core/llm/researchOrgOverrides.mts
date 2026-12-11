/**
 * The stored row of an organisation's own Investigate limits (the `swarm` chat tier): the values an admin of the
 * organisation set below the instance's RESEARCH_* environment values. This module only keeps the row; what a value
 * means, the clamp to the instance ceiling and the check of a tier live in
 * usecases/ai/directChat/research/researchOrgLimits.mts, the route in routes/orgInvestigate.mts.
 *
 *   - stored under `org_research_limits_<orgId>` in configStore, torn down with the organisation;
 *   - memoised for CACHE_TTL_MS per organisation (every Investigate turn and app run asks); a save drops the memo;
 *   - a failed read on the hot path reads as "no row" (the instance values), never as an error.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type ConfigStore = {
    getConfig: (key: string) => Promise<unknown>;
    setConfig: (key: string, value: unknown) => Promise<unknown>;
};

const configStore = (): ConfigStore => nodeRequire('../../stores/configStore') as ConfigStore;
const log = nodeRequire('../../telemetry/log') as { warn: (msg: string) => void };
const { RESEARCH_LIMITS_CONFIG_KEY_PREFIX } = nodeRequire('../../stores/lib/orgConfigKeyPrefixes') as { RESEARCH_LIMITS_CONFIG_KEY_PREFIX: string };

export const CONFIG_KEY_PREFIX: string = RESEARCH_LIMITS_CONFIG_KEY_PREFIX;
const CACHE_TTL_MS = 30_000;

const memo = new Map<string, { at: number; row: unknown }>();

export function researchOverridesKey(orgId: string): string {
    return `${CONFIG_KEY_PREFIX}${orgId}`;
}

/** The stored row, read fresh (throws when the store does): what the settings screen shows. */
export async function readResearchOverridesRow(orgId: string, store: Pick<ConfigStore, 'getConfig'> = configStore()): Promise<unknown> {
    return (await store.getConfig(researchOverridesKey(orgId))) ?? null;
}

/** The stored row for a run, memoised. Never throws: no organisation or a failed read is null. */
export async function cachedResearchOverridesRow(orgId: string | null | undefined, store?: Pick<ConfigStore, 'getConfig'>): Promise<unknown> {
    if (!orgId) return null;
    const hit = memo.get(orgId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.row;
    let row: unknown = null;
    try {
        row = await readResearchOverridesRow(orgId, store);
    } catch (err) {
        log.warn(`[ResearchLimits] limits of org ${orgId} unreadable, the instance values apply: ${(err as Error).message}`);
    }
    memo.set(orgId, { at: Date.now(), row });
    return row;
}

/** Save the row (the caller checked the person is an admin of the organisation and clamped the values). */
export async function saveResearchOverridesRow(orgId: string, value: Record<string, unknown>, updatedBy: string | null, store: Pick<ConfigStore, 'setConfig'> = configStore()): Promise<void> {
    await store.setConfig(researchOverridesKey(orgId), { ...value, updatedAt: new Date().toISOString(), updatedBy });
    memo.delete(orgId);
}

/** Forget the memo (tests, and a save from elsewhere). */
export function forgetResearchOverrides(orgId?: string): void {
    if (orgId) memo.delete(orgId); else memo.clear();
}
