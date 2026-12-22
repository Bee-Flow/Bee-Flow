// @typecheck
/**
 * Model resolution — resolves tier-based model configs to actual model IDs
 */
const { resolveModelId } = require('../aiAgent');
const { getEUAwareTiers, getCustomTierById } = require('../llm/modelResolver');
const { getPermittedTierKeys, loadGroupTierRule } = require('../entitlements/userTiers');
const { readRetiredTier } = require('../entitlements/retiredTiers.mts');
const log = require('../../telemetry/log');

/**
 * Same resolution as resolveAgentModel, but also reports WHICH tier produced
 * the model.
 *
 * The tier is known here for free — it is either the one the agent declared or
 * the one the classifier picked — and it is the only place that knows it. Drop
 * it and the caller has to reverse-map the model id back to a tier, which is
 * ambiguous the moment two tiers share a model (the normal case on a
 * self-hosted box with one good model): storage order then decides, and an
 * agent silently runs on Deep Thinking's ceiling and effort. See
 * llm/modelResolver.findTierKeyForModel.
 *
 * `tierKey` is null when no tier produced the model — an unconfigured tier
 * falling through to the global default. Callers should treat that as "no tier
 * settings", not as a tier named null.
 *
 * `auto` in a conversation keeps the tier of its previous turn while the
 * prompt cache is warm (core/llm/tierStickiness.mts); `userContext.conversationId`
 * names that conversation (none on a first turn or an ephemeral chat).
 *
 * @param {{ userId?: string | null, session?: Express.Session | null, conversationId?: string | null } | null} [userContext]
 * @returns {Promise<{modelId: string, tierKey: string|null}>}
 * @param {string | null | undefined} agentModel   none resolves as tier:auto
 * @param {string} userMessage
 */
async function resolveAgentModelWithTier(agentModel, userMessage, globalConfig, userContext = null) {
    // Not a tier-based model — force tier:auto resolution
    if (!agentModel || !agentModel.startsWith('tier:')) {
        log.info(`[AgentRuntime] Model "${agentModel || 'none'}" is not tier-based, resolving as tier:auto`);
        // Recurse with tier:auto to use the tier system
        return resolveAgentModelWithTier('tier:auto', userMessage, globalConfig, userContext);
    }

    // strip 'tier:'; a retired tier (Flow, `standard`) runs on the tier that replaced it
    const tierName = String(readRetiredTier(agentModel.substring(5)));
    const orgId = globalConfig?.organizationId || globalConfig?.userOrgId;
    const who = { userOrgId: orgId || null, userId: userContext?.userId || null };
    // Only explicit custom selections may use the organisation map. Keep
    // custom models out of the automatic classifier's candidate set.
    if (tierName.startsWith('custom:')) {
        // Check the definition in the agent's organisation. A same-named
        // tier in the caller's home organisation may allow different tasks.
        const denied = 'This model tier is not available for agent chat.';
        if (!who.userId) throw new Error(denied);
        const { user, tierPermittedByGroups } = await loadGroupTierRule(who.userId);
        if (!user || !tierPermittedByGroups(tierName)) throw new Error(denied);
        const tier = await getCustomTierById(tierName, who);
        if (!tier?.modelId || !Array.isArray(tier.allowedTaskTypes) || !tier.allowedTaskTypes.includes('agent_chat')) {
            throw new Error(denied);
        }
        return { modelId: tier.modelId, tierKey: tierName };
    }
    const tiers = await getEUAwareTiers(who);

    // Fixed tier (fast/thinking/pro) — just look up the model
    if (tierName !== 'auto') {
        const tier = tiers[tierName];
        if (tier?.modelId) {
            log.info(`[AgentRuntime] Tier "${tierName}" → model: ${tier.modelId}`);
            return { modelId: tier.modelId, tierKey: tierName };
        }
        // Tier not configured, fall back to default
        log.info(`[AgentRuntime] Tier "${tierName}" not configured, using default`);
        return { modelId: resolveModelId(globalConfig.model), tierKey: null };
    }

    // Auto tier — restrict the classifier to tiers the user is permitted to use,
    // so it can't pick a premium tier the user lacks access to.
    let classifierTiers = tiers;
    if (userContext?.userId) {
        try {
            const permitted = await getPermittedTierKeys({
                userId: userContext.userId,
                session: userContext.session,
            });
            const filtered = {};
            for (const [key, value] of Object.entries(tiers)) {
                if (permitted.has(key)) filtered[key] = value;
            }
            // Always keep `fast` available as the safety-net fallback below.
            if (!filtered.fast && tiers.fast) filtered.fast = tiers.fast;
            classifierTiers = filtered;
        } catch (err) {
            log.info(`[AgentRuntime] Could not load permitted tiers for user ${userContext.userId}: ${/** @type {Error} */ (err).message}`);
        }
    }

    try {
        const { classifyWithLLM } = require('../llm/promptClassifier');
        const { previousTurnTier, stickyTier } = require('../llm/tierStickiness.mts');
        const previous = await previousTurnTier({ conversationId: userContext?.conversationId, userId: userContext?.userId });
        const previousTier = previous && classifierTiers[previous.tier]?.modelId ? previous.tier : null;
        // The ids let the classifier see the Privacy Shield: with one on, the
        // raw message does not go to an external classifier model.
        const result = await classifyWithLLM(userMessage, classifierTiers, { userOrgId: orgId || null, userId: userContext?.userId || null, previousTier });
        if (previous) {
            const decision = await stickyTier({ previous, classified: result, tiers: classifierTiers });
            if (decision.held) log.info(`[AgentRuntime] Auto: kept tier="${decision.tier}" over "${result.tier}" (${decision.reason})`);
            result.tier = decision.tier;
        }
        // Which tier actually supplied the model — the classifier's pick only
        // when that tier is configured, otherwise the `fast` safety net. The
        // caller uses this for the generation settings, so it has to name the
        // tier the model really came from, not the one we asked for.
        const picked = classifierTiers[result.tier]?.modelId ? result.tier
            : (classifierTiers.fast?.modelId || tiers.fast?.modelId) ? 'fast'
                : null;
        const model = classifierTiers[result.tier]?.modelId || classifierTiers.fast?.modelId || tiers.fast?.modelId || resolveModelId(globalConfig.model);
        log.info(`[AgentRuntime] Auto: tier="${result.tier}" → model: ${model} (${result.method}: ${result.reason})`);
        return { modelId: model, tierKey: picked };
    } catch (err) {
        log.info(`[AgentRuntime] Auto classification failed: ${/** @type {Error} */ (err).message}, using default`);
        const fallback = classifierTiers.fast?.modelId || tiers.fast?.modelId;
        return fallback
            ? { modelId: fallback, tierKey: 'fast' }
            : { modelId: resolveModelId(globalConfig.model), tierKey: null };
    }
}

/**
 * The model id only. Kept as the entry point for every caller that does not
 * need the tier (KB summaries, support classifier, …) and for the test doubles
 * that stub this module with a plain string.
 * @param {string} userMessage
 * @param {{ userId: string; session: Express.Session | undefined; } | null} [userContext]
 * @param {string | null | undefined} agentModel
 */
async function resolveAgentModel(agentModel, userMessage, globalConfig, userContext = null) {
    const { modelId } = await resolveAgentModelWithTier(agentModel, userMessage, globalConfig, userContext);
    return modelId;
}

module.exports = { resolveAgentModel, resolveAgentModelWithTier };
