// @typecheck strict
/**
 * The model tiers a playbook phase may run on.
 */

'use strict';

// The depth axis the dialog offers (licensing/tierMeta DEPTH_TIER_KEYS): which
// of them a given person may pick is decided there against
// /ai/config/tiers-for-user; this set only keeps an unknown string out of the
// builder's `modelTier`. `pro` and `deep_thinking` are the same tier.
const TIERS = new Set(['fast', 'auto', 'thinking', 'pro', 'deep_thinking']);

/**
 * A stored or sent tier as a playbook reads it: a retired tier (`standard`,
 * the Flow tier) as the tier that replaced it, then one of TIERS or null.
 * @param {unknown} value
 * @returns {string | null}
 */
function playbookTier(value) {
    const name = require('../../core/entitlements/retiredTiers.mts').readRetiredTier(value);
    return typeof name === 'string' && TIERS.has(name) ? name : null;
}

module.exports = { TIERS, playbookTier };
