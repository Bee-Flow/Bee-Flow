// @typecheck strict
/**
 * A plan can sell an individual capability without granting a paid tier.
 * Check the billing window independently for both routes to a capability.
 *
 * @typedef {{ status?: string, trial_end_date?: string | Date | null, payment_status?: string | null, plan_id?: string | null, plan_name?: string | null,
 *   plan_tier?: string | null, billing_cycle_start?: string | Date | null, stripe_subscription_id?: string | null }} SubscriptionRow
 */
const tiers = require('./tiers');
const { tierFromPlanName } = require('./tierResolution');

/** @param {SubscriptionRow | null | undefined} sub */
function isCurrentSubscription(sub) {
    if (sub?.status === 'active') return true;
    if (sub?.status !== 'trialing' || !sub.trial_end_date) return false;
    const trialEnd = new Date(sub.trial_end_date).getTime();
    // A settled payment can precede the webhook that promotes a trial.
    return Number.isFinite(trialEnd) && (trialEnd > Date.now() || sub.payment_status === 'paid');
}

/** @param {SubscriptionRow | null | undefined} sub */
function resolveTierFromSubscription(sub) {
    if (!sub || !isCurrentSubscription(sub)) return null;
    const tier = sub.plan_tier || tierFromPlanName(sub.plan_name);
    return tier && tiers.isValidTier(tier) ? tiers.normalizeTier(tier) : null;
}

module.exports = { isCurrentSubscription, resolveTierFromSubscription };
