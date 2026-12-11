/** @typedef {import('../../auth/orgScope').OrgScopeRequest} OrgScopeRequest */
// @typecheck
/**
 * Subscription Limit Enforcement
 * 
 * Shared module for checking subscription-based usage limits.
 * Used by agent chat, direct chat, group chat, and resource creation.
 * Supports both org-scoped limits and consumer account limits.
 */

const userStore = require('../../stores/userStore');
const { orgScope } = require('../../auth/orgScope');
const usageStore = require('../../stores/usageStore');
const license = require('../../license/index');
// Org-health capture (fire-and-forget, never throws, no awaits added) — this
// is THE single spot where cloud subscription blocks are decided for chat,
// browser, terminal, security and swarm surfaces, so emitting here makes the
// silent "org can't chat" state visible per org in the admin dashboard.
const orgHealth = require('../../services/orgHealth');
const log = require('../../telemetry/log');
const { unavailable } = require('../../shared/httpErrors');
const { bestEffort, fallback } = require('../../utils/bestEffort');
const { checkSelfHostedUserLimit } = require('./selfHostedBudget.mts');
const { planCap } = require('../../license/planCaps.mts');

// One-shot 80 %-of-cap notification. Sends a single email to the org's
// admin(s) per billing period. Idempotency is enforced via the
// notifications_sent table — the key `(organization, orgId,
// 'cost_threshold_80:<period>')` is unique. Failures are swallowed.
/**
 * @param {string} orgId
 * @param {number} cap
 * @param {number} current
 * @param {string} periodKey
 */
async function _notifyCostThreshold(orgId, cap, current, periodKey) {
    try {
        const kind = `cost_threshold_80:${periodKey}`;
        const claimed = await userStore.claimNotification(
            'organization', orgId, kind,
            null, { cap, current }
        );
        if (!claimed) return; // already sent this period

        const { getAll } = require('../../db');
        const admins = await getAll(
            `SELECT email FROM users WHERE "organizationId" = $1 AND (role = 'admin' OR "orgRole" IN ('org_admin', 'admin')) AND email IS NOT NULL AND email <> '' LIMIT 5`,
            [orgId],
        );
        const recipients = (admins || []).map(a => a.email).filter(Boolean);
        if (recipients.length === 0) return;

        const { sendServiceEmail } = require('../../utils/emailService');
        const pct = Math.round((current / cap) * 100);
        const subject = `Bee Flow: ${pct}% of your monthly cost limit reached`;
        const text = `Your organization has used €${current.toFixed(2)} of the €${cap.toFixed(2)} monthly limit (${pct}%). When usage reaches 100%, AI calls will be blocked until the next billing period.\n\nContact your administrator to raise the cap if needed.`;
        await sendServiceEmail({ to: recipients.join(', '), subject, text }).catch((e) => bestEffort('core/entitlements/limits:_notifyCostThreshold', e));
    } catch (e) {
        log.warn('[Limits] cost threshold notify failed:', /** @type {Error} */ (e).message);
    }
}

// ── Consumer account limits ──────────────────────────────────────────────────

/**
 * Check limits for consumer (org-less) accounts.
 * Looks up a system plan named '__consumer_default__' and enforces
 * its limits against per-user usage.
 * 
 * @param {string} userId - User ID
 * @param {string} agentType - 'chat' | 'browser' | etc.
 * @returns {Promise<string|null>} Error message if limit exceeded, null otherwise
 */
async function checkConsumerLimits(userId, agentType) {
    const allPlans = await userStore.getAllPlans();
    const consumerPlan = allPlans.find(p => p.name === '__consumer_default__');
    if (!consumerPlan) return null; // No consumer plan = no limits

    const limits = consumerPlan;
    const now = new Date();
    // Consumer billing period: rolling calendar month from 1st
    const startDate = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const endDate = now.toISOString();

    const summary = await usageStore.getUsageSummary({ startDate, endDate, userId });

    // Check total messages limit
    if (limits.max_messages_per_month !== null && limits.max_messages_per_month !== undefined) {
        if ((summary.total_calls || 0) >= limits.max_messages_per_month) {
            return `You have reached your monthly message limit (${limits.max_messages_per_month.toLocaleString()} messages). Upgrade to an organization plan for higher limits.`;
        }
    }

    // Check total tokens limit
    if (limits.max_tokens_per_month !== null && limits.max_tokens_per_month !== undefined) {
        if ((summary.total_tokens || 0) >= limits.max_tokens_per_month) {
            return `You have reached your monthly token limit (${limits.max_tokens_per_month.toLocaleString()} tokens). Upgrade to an organization plan for higher limits.`;
        }
    }

    // Check cost limit
    if (limits.max_cost_per_month !== null && limits.max_cost_per_month !== undefined) {
        if ((summary.total_estimated_cost || 0) >= limits.max_cost_per_month) {
            return `You have reached your monthly cost limit (\u20ac${limits.max_cost_per_month.toFixed(2)}). Upgrade to an organization plan for higher limits.`;
        }
    }

    // Check per-agent-type message limit
    if (limits.max_messages_by_type && agentType && limits.max_messages_by_type[agentType] !== undefined) {
        const typeLimit = limits.max_messages_by_type[agentType];
        if (typeLimit !== null) {
            const byType = await usageStore.getUsageByAgentType({ startDate, endDate, userId });
            const typeUsage = byType.find(t => t.agent_type === agentType);
            if (typeUsage && typeUsage.calls >= typeLimit) {
                /** @type {Record<string, string>} */
                const typeLabels = { chat: 'Chat', browser: 'Browser Agent', terminal: 'Terminal Agent', security: 'Security Agent', swarm: 'Investigate' };
                return `You have reached your monthly ${typeLabels[agentType] || agentType} message limit (${typeLimit.toLocaleString()} messages). Upgrade to an organization plan for higher limits.`;
            }
        }
    }

    return null;
}

/**
 * Check consumer resource limits against the __consumer_default__ plan.
 * 
 * @param {string} userId - User ID
 * @param {'users'|'agents'|'knowledge_sources'} resourceType - Type of resource ('users' has no per-user limit)
 * @param {number} currentCount - Current count of resources owned by user
 * @returns {Promise<string|null>} Error message if limit exceeded, null otherwise
 */
async function checkConsumerResourceLimits(userId, resourceType, currentCount) {
    const allPlans = await userStore.getAllPlans();
    const consumerPlan = allPlans.find(p => p.name === '__consumer_default__');
    if (!consumerPlan) return null;

    /** @type {Record<string, string>} */
    const fieldMap = {
        agents: 'max_agents',
        knowledge_sources: 'max_knowledge_sources',
    };
    const field = fieldMap[resourceType];
    if (!field) return null;

    const max = consumerPlan[field];
    if (max !== null && max !== undefined && currentCount >= max) {
        /** @type {Record<string, string>} */
        const labels = { agents: 'agents', knowledge_sources: 'knowledge sources' };
        return `You have reached your limit of ${max} ${labels[/** @type {'agents'|'knowledge_sources'} */ (resourceType)]}. Upgrade to an organization plan for higher limits.`;
    }
    return null;
}

// ── Org-scoped limits ────────────────────────────────────────────────────────

/**
 * Check if an organisation has exceeded any subscription limits.
 * For consumer accounts (no org), falls back to consumer plan limits.
 * Returns an error message string if blocked, or null if OK.
 * 
 * @param {string|null} orgId - Organisation ID
 * @param {string} agentType - 'chat' | 'browser' | 'terminal' | 'security' | 'swarm'
 * @param {string|null} userId - User ID (used for consumer account fallback)
 * @returns {Promise<string|null>} Error message if limit exceeded, null otherwise
 */
async function checkSubscriptionLimits(orgId, agentType, userId = null) {
    // No Stripe subscriptions off the cloud: every non-cloud mode (the retired
    // 'private-cloud' too) skips the limit stack, so a misconfigured
    // DEPLOYMENT_MODE can't activate cloud billing. Self-hosted only checks the
    // per-user AI budget (selfHostedBudget.js).
    const mode = process.env.DEPLOYMENT_MODE || 'cloud';
    if (mode !== 'cloud') return mode === 'self-hosted' && userId ? checkSelfHostedUserLimit(userId) : null;

    // A server-wide licence makes the entire install run at the licence tier
    // — every org/user is covered by it, so no Stripe subscription is needed.
    // Belt-and-suspenders: the non-cloud check above already returns null, but
    // a governing server licence is the canonical reason to skip. On Bee Flow
    // Cloud the server licence does NOT govern — each org must hold its own
    // subscription — so we deliberately do NOT skip the check there
    // (serverLicenseGovernsOrgs() is false). See server/license/index.js.
    try {
        if (license.serverLicenseGovernsOrgs()) {
            const serverTier = await license.getServerLicenseTier();
            if (serverTier && serverTier !== license.COMMUNITY_FALLBACK) return null;
        }
    } catch (err) { fallback('core/entitlements/limits:serverLicenseTier', err); /* subscription check still applies */ }

    if (!orgId) {
        // Consumer account — check per-user limits
        if (!userId) return null;
        return checkConsumerLimits(userId, agentType);
    }
    const limits = await userStore.getEffectiveLimits(orgId);
    if (!limits) {
        // No active subscription on cloud — block all paid surfaces. The
        // UI redirects org admins to the License page where they can pick
        // a plan; everyone else gets this 403 message until an admin
        // subscribes. Self-hosted is short-circuited above.
        orgHealth.problem('chat.subscription_blocked', {
            orgId, source: 'limits', meta: { agentType, reason: 'no_subscription' },
        });
        return 'Your organization does not have an active subscription. Ask an organisation admin to choose a plan in Admin → Organisation → Licence & usage.';
    }

    // A suspended, dunning-capped or cancelled subscription is fully blocked.
    const blocked = {
        suspended: 'Your organization\'s subscription is suspended. Please contact your administrator.',
        manual_action_required: 'Your organization\'s subscription is suspended because payment could not be collected. Ask your administrator to update the payment method.',
        cancelled: 'Your organization\'s subscription has been cancelled. Please contact your administrator.',
    }[/** @type {string} */ (limits.status)];
    if (blocked) {
        orgHealth.problem('chat.subscription_blocked', { orgId, source: 'limits', meta: { agentType, reason: limits.status } });
        return blocked;
    }

    // Get usage for the current billing period (respects billing_cycle_start)
    const sub = await userStore.getOrgSubscription(orgId);
    const period = userStore.getBillingPeriod(sub);
    const summary = await usageStore.getUsageSummary({ startDate: period.startDate, endDate: new Date().toISOString(), organizationId: orgId });

    // Resolve pooled vs per-user budget mode for this org. '1' = pooled
    // (legacy default); '0' = each active seat gets cap / seats as their
    // personal slice. Failure to load the row falls back to pooled.
    let pooled = true;
    try {
        const org = await userStore.getOrganization(orgId);
        pooled = (org?.usage_pooled ?? '1') !== '0' && org?.usagePooled !== false;
    } catch (err) { fallback('core/entitlements/limits:checkSubscriptionLimits', err); /* keep pooled = true */ }

    // Check total messages limit
    if (limits.max_messages_per_month !== null && limits.max_messages_per_month !== undefined) {
        if ((summary.total_calls || 0) >= limits.max_messages_per_month) {
            orgHealth.problem('chat.budget_exhausted', {
                orgId, source: 'limits', meta: { agentType, reason: 'message_limit' },
            });
            return `Your organization has reached its monthly message limit (${limits.max_messages_per_month.toLocaleString()} messages). Please contact your administrator.`;
        }
    }

    // Check total tokens limit
    if (limits.max_tokens_per_month !== null && limits.max_tokens_per_month !== undefined) {
        if ((summary.total_tokens || 0) >= limits.max_tokens_per_month) {
            orgHealth.problem('chat.budget_exhausted', {
                orgId, source: 'limits', meta: { agentType, reason: 'token_limit' },
            });
            return `Your organization has reached its monthly token limit (${limits.max_tokens_per_month.toLocaleString()} tokens). Please contact your administrator.`;
        }
    }

    // Check cost limit. For PAYG plans the billed_cost (post-markup) is the
    // figure the customer actually pays, so prefer it when available; fall
    // back to estimated_cost for fixed plans. The hard stop kicks in at
    // 100 % and an idempotent 80 %-of-cap warning email is sent once per
    // (orgId, billing-period) tuple. Both gates are keyed on the same
    // billing window so the warning resets cleanly each period.
    //
    // When the org runs in per-user mode (`usage_pooled = '0'`), each user
    // gets cap / max(active_seats, 1) as a personal slice. The org-wide
    // warning email still fires off the pooled total at 80 % so the admin
    // sees plan-wide pressure regardless of mode.
    if (limits.max_cost_per_month !== null && limits.max_cost_per_month !== undefined) {
        const billed = Number(summary.total_billed_cost || 0);
        const estimated = Number(summary.total_estimated_cost || 0);
        const cost = billed > 0 ? billed : estimated;
        const cap = Number(limits.max_cost_per_month);
        if (pooled) {
            if (cost >= cap) {
                orgHealth.problem('chat.budget_exhausted', {
                    orgId, source: 'limits', meta: { agentType, reason: 'cost_limit' },
                });
                return `Your organization has reached its monthly cost limit (\u20ac${cap.toFixed(2)}). Please contact your administrator.`;
            }
        } else if (userId) {
            const seats = Math.max(1, await userStore.getActiveSeatCount(orgId).catch(() => 1));
            const perUserCap = cap / seats;
            const uSummary = await usageStore.getUsageSummary({ startDate: period.startDate, endDate: new Date().toISOString(), organizationId: orgId, userId });
            const uBilled = Number(uSummary?.total_billed_cost || 0);
            const uEstimated = Number(uSummary?.total_estimated_cost || 0);
            const uCost = uBilled > 0 ? uBilled : uEstimated;
            if (uCost >= perUserCap) {
                orgHealth.problem('chat.budget_exhausted', {
                    orgId, source: 'limits', meta: { agentType, reason: 'per_user_cost_limit' },
                });
                return `You have reached your personal AI usage budget for this period (\u20ac${perUserCap.toFixed(2)}). Pooled usage is disabled \u2014 contact your administrator.`;
            }
        }
        if (cap > 0 && cost >= cap * 0.8) {
            // Fire-and-forget 80 % warning, gated by claimNotification so a
            // hot loop of chat requests doesn't fan out to N emails.
            const periodKey = (period.startDate || '').slice(0, 10); // YYYY-MM-DD
            setImmediate(() => {
                _notifyCostThreshold(orgId, cap, cost, periodKey).catch((e) => bestEffort('core/entitlements/limits:checkSubscriptionLimits#2', e));
            });
        }
    }

    // Check per-agent-type message limit
    if (limits.max_messages_by_type && agentType && limits.max_messages_by_type[agentType] !== undefined) {
        const typeLimit = limits.max_messages_by_type[agentType];
        if (typeLimit !== null) {
            const byType = await usageStore.getUsageByAgentType({ startDate: period.startDate, endDate: new Date().toISOString(), organizationId: orgId });
            const typeUsage = byType.find(t => t.agent_type === agentType);
            if (typeUsage && typeUsage.calls >= typeLimit) {
                /** @type {Record<string, string>} */
                const typeLabels = { chat: 'Chat', browser: 'Browser Agent', terminal: 'Terminal Agent', security: 'Security Agent', swarm: 'Investigate' };
                orgHealth.problem('chat.budget_exhausted', {
                    orgId, source: 'limits', meta: { agentType, reason: 'per_type_message_limit' },
                });
                return `Your organization has reached its monthly ${typeLabels[agentType] || agentType} message limit (${typeLimit.toLocaleString()} messages). Please contact your administrator.`;
            }
        }
    }

    return null; // All good
}

/**
 * Check if creating a new resource would exceed org limits.
 * For consumer accounts, falls back to consumer plan limits.
 * Returns an error message string if blocked, or null if OK.
 * 
 * @param {string|null} orgId - Organisation ID
 * @param {'users'|'agents'|'knowledge_sources'} resourceType - Type of resource
 * @param {number} currentCount - Current count of resources
 * @param {string|null} userId - User ID (used for consumer account fallback)
 * @returns {Promise<string|null>} Error message if limit exceeded, null otherwise
 */
async function checkResourceLimits(orgId, resourceType, currentCount, userId = null) {
    if (!orgId) {
        // Consumer account — check per-user resource limits
        if (!userId) return null;
        return checkConsumerResourceLimits(userId, resourceType, currentCount);
    }
    const limits = await userStore.getEffectiveLimits(orgId);

    /** @type {Record<string, string>} */
    const fieldMap = {
        users: 'max_users',
        agents: 'max_agents',
        knowledge_sources: 'max_knowledge_sources',
    };
    const field = fieldMap[resourceType];
    if (!field) return null;

    let max = planCap(limits, field); // null off cloud: the server licence governs there

    // For 'users', a license-issued seat cap also applies. When both a
    // subscription plan limit and a license max_seats exist, the lower of
    // the two wins — a customer can't bypass a seat-licensed pack by
    // bolting it onto a higher-tier subscription plan.
    if (resourceType === 'users') {
        try {
            const seatCap = await license.getMaxSeatsForOrg(orgId);
            if (seatCap !== null && (max === null || max === undefined || seatCap < max)) {
                max = seatCap;
            }
        } catch (err) {
            // An unreadable seat cap must not read as "no cap": a seat-licensed org could add users past it.
            log.warn(`[Limits] seat cap lookup failed: ${/** @type {Error} */ (err).message}`);
            throw unavailable('seat_cap_unavailable', 'Seat limit could not be checked');
        }
    }

    // Inclusive cap: `max` means "up to N", so the (N+1)th creation is blocked,
    // as in userStore.createUserWithSeatCheck (FOR UPDATE COUNT ≥ max → block).
    if (max !== null && max !== undefined && currentCount >= max) {
        /** @type {Record<string, string>} */
        const labels = { users: 'users', agents: 'agents', knowledge_sources: 'knowledge sources' };
        return `Your organization has reached its limit of ${max} ${labels[resourceType]}. Please upgrade your plan or contact your administrator.`;
    }

    return null;
}

/**
 * Resolve the user's primary org ID from request session.
 * Returns orgId string or null.
 *
 * The HOME org, never the one a group grants: a quota belongs to the tenant
 * that pays for the account, and charging a group's org would bill whoever
 * happened to share a group with the caller. `auth/orgScope.js` does the read.
 * @param {OrgScopeRequest | null} req
 */
async function resolveOrgId(req) {
    const scope = await orgScope(req);
    // Super admin has no org restriction
    return scope.isSuperAdmin ? null : scope.homeOrgId;
}

module.exports = {
    checkSubscriptionLimits,
    checkResourceLimits,
    checkConsumerLimits,
    checkConsumerResourceLimits,
    resolveOrgId,
};
