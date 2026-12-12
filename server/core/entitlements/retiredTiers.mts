/**
 * retiredTiers.mts: tiers the product does not offer any more, each read as the tier
 * that took its place.
 *
 * `standard` was the Flow tier (a direct-chat tier with orchestrated stages).
 * A stored choice of it (a person's or organisation's tier, an agent's,
 * automation's or playbook's `modelTier`, a group's allowed tiers, a
 * classifier answer, a request from an older client) now runs on `thinking`.
 * A stored tier-mapping row under a retired key is kept in the config but
 * never offered or resolved: see withoutRetiredTiers.
 *
 * A leaf module on purpose: the tier gates, the resolvers and the request
 * schemas all read it, and none of them should need the model resolver for it.
 */

export const RETIRED_TIERS: Readonly<Record<string, string>> = Object.freeze({ standard: 'thinking' });

/**
 * A tier name with a retired tier read as its replacement; anything else as given.
 * Keeps the form it came in: `standard` → `thinking`, `tier:standard` → `tier:thinking`.
 */
export function readRetiredTier<T>(value: T): T | string {
    if (typeof value !== 'string') return value;
    const prefixed = value.startsWith('tier:');
    const bare = prefixed ? value.slice('tier:'.length) : value;
    const replacement = Object.hasOwn(RETIRED_TIERS, bare) ? RETIRED_TIERS[bare] : undefined;
    if (!replacement) return value;
    return prefixed ? `tier:${replacement}` : replacement;
}

/**
 * A tier map without the rows of retired tiers: what a person or a resolver may
 * be offered. The stored config is not touched; this returns a copy when a
 * retired row is present, the map itself otherwise.
 */
export function withoutRetiredTiers<M extends Record<string, unknown> | null | undefined>(tiers: M): M {
    if (!tiers || typeof tiers !== 'object') return tiers;
    const retired = Object.keys(RETIRED_TIERS);
    if (!retired.some((key) => Object.hasOwn(tiers, key))) return tiers;
    const copy: Record<string, unknown> = { ...tiers };
    for (const key of retired) delete copy[key];
    return copy as M;
}
