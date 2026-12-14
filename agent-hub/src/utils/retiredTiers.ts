// Tiers the product no longer offers, each read as the tier that took its
// place (the server's core/entitlements/retiredTiers.mts). `standard` was the Flow
// tier: a stored, persisted or remembered choice of it now means Think.
const RETIRED_TIERS: Readonly<Record<string, string>> = Object.freeze({ standard: 'thinking' });

/** A tier key with a retired tier read as its replacement; anything else as given. */
export function readRetiredTier(key: string): string;
export function readRetiredTier(key: string | null | undefined): string | null | undefined;
export function readRetiredTier(key: string | null | undefined) {
    return key && Object.hasOwn(RETIRED_TIERS, key) ? RETIRED_TIERS[key] : key;
}
