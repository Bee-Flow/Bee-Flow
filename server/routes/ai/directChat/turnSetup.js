// @typecheck
/**
 * Direct Chat — per-turn setup: EU-aware tier/model resolution (incl.
 * auto-classification and the vision override), provider/adapter resolution,
 * conversation-ownership check and subscription-limit enforcement.
 *
 * The cheap refusals run first, before the SSE handshake: a tier the person's
 * groups leave out is still a JSON 403 (the client's httpTurnErrorFrom path),
 * and ownership and subscription limits are DB reads. Then the stream opens,
 * so the slow part — auto classification and the provider lookup, which can
 * fetch model lists — runs under a named phase instead of a silent wait.
 *
 * Every early-exit path in here answers the response itself (a 403 JSON, or an
 * SSE-shaped error) and returns null; otherwise the result carries the open
 * stream as `sse`.
 */

const {
    getAIConfig,
    getProviderForModel,
} = require('../../../core/aiAgent');
const configStore = require('../../../stores/configStore');
const { getAdapter } = require('../../../core/providers');
const agentStore = require('../../../stores/agentStore');
const { checkSubscriptionLimits, resolveOrgId } = require('../../../core/entitlements/limits');
const orgHealth = require('../../../services/orgHealth');
const log = require('../../../telemetry/log');
const { openSse } = require('../../../core/http/sseHelpers');
const { resolveTurnTier, turnTierRefusal } = require('../../../core/llm/resolveTurnModel');
const { emitPhase, emitPhaseEnd } = require('../../../core/agentRuntime/phaseEvents');

const PROVIDER_UNAVAILABLE = 'No AI provider is available for this model. Ask an administrator to check the model configuration.';

/**
 * The subscription limits of a turn: chat, and for Investigate also its own `swarm` budget. The first refusal wins.
 * @param {string | null | undefined} orgId
 * @param {string} tier
 * @param {string} userId
 */
async function checkTurnLimits(orgId, tier, userId) {
    const chatError = await checkSubscriptionLimits(orgId, 'chat', userId);
    if (chatError || tier !== 'swarm') return chatError;
    return checkSubscriptionLimits(orgId, 'swarm', userId);
}

async function resolveTurnSetup({ req, res, userId, message, modelTier, conversationId, attachments }) {
    // EU mode + org privacy shield: resolve user's org early.
    const { resolveUserOrgIds: resolveOrgIdsForTiers } = require('../../../auth');
    require('../../../stores/userStore');
    const { getUserTierMap, resolveEffectiveOrgId } = require('../../../core/llm/modelResolver');
    // Raw membership set stays uncached — it's the KB-visibility authz input below.
    const orgIdsForTiers = await resolveOrgIdsForTiers(req);
    // Tier-org: reuse the set when present; else resolve + cache (super-admin /
    // no-direct-org fallback — the getAllGroups path, now memoised per user/~45s).
    let userOrgForTiers = orgIdsForTiers && orgIdsForTiers.size > 0
        ? Array.from(orgIdsForTiers)[0]
        : await resolveEffectiveOrgId(req, { userId });

    // Resolve model from tier config — EU-aware base tiers merged with
    // global/org custom tiers via the centralized resolver (getUserTierMap
    // is the single source of truth). The auto-classifier below still only
    // sees the standard tiers (see classifyTiers) so custom tiers can never
    // be auto-selected — they must be explicitly chosen by the user.
    let tiers = await getUserTierMap({ userOrgId: userOrgForTiers, userId });
    let disableSearchOnUpload = false;
    let webSearchGuardPiiCategories = null;
    if (userOrgForTiers) {
        const shield = await configStore.getConfig(`org_privacy_shield_${userOrgForTiers}`);
        if (shield?.enabled) {
            if (shield.euModeEnabled) {
                log.info(`[DirectChat] EU mode active for org ${userOrgForTiers}`);
            }
            disableSearchOnUpload = !!shield.disableSearchOnUpload;
            if (disableSearchOnUpload) log.info(`[DirectChat] Org ${userOrgForTiers}: disableSearchOnUpload=true`);
            if (Array.isArray(shield.webSearchGuardPiiCategories) && shield.webSearchGuardPiiCategories.length > 0) {
                webSearchGuardPiiCategories = shield.webSearchGuardPiiCategories;
                log.info(`[DirectChat] Org ${userOrgForTiers}: webSearchGuardPiiCategories=${webSearchGuardPiiCategories.length} categories (monitoring${shield.webSearchGuardEnabled ? ' + blocking' : ' only'})`);
            }
        }
    }
    let resolvedTier = modelTier || 'fast';

    // Defensive gate: the Flow tier (key 'standard') requires BOTH:
    //   - `flow`   — the tier opt-in beta feature
    //   - `skills` — the runtime dependency (Flow bootstraps chat-local
    //                session skills; see the session-skill setup in
    //                toolStackAssembly.js)
    // The frontend already hides the option when either is ungranted — this
    // just stops a hand-crafted request.
    if (resolvedTier === 'standard') {
        const { userHasBetaFeature } = require('../../../core/entitlements/betaFeatures');
        const [hasFlow, hasSkills] = await Promise.all([
            userHasBetaFeature(userId, 'flow', req.session).catch(() => false),
            userHasBetaFeature(userId, 'skills', req.session).catch(() => false),
        ]);
        if (!hasFlow || !hasSkills) {
            log.warn(`[DirectChat] User ${userId} requested Flow tier without required betas (flow=${hasFlow}, skills=${hasSkills}) — falling back to fast`);
            resolvedTier = 'fast';
        }
    }

    // Which tier: core/llm/resolveTurnModel — `auto` is classified, a tier the
    // person's groups do not allow is refused (403, as the builders do).
    // Custom tiers are stripped from the auto pool — they require explicit
    // user choice and must never win automatic selection. Swarm is also
    // excluded (auto must never spend the cost of a multi-agent swarm without
    // the user asking). Flow (standard) IS eligible for auto, but the
    // classifier is instructed to reserve it for clear multi-stage tasks.
    const refusal = await turnTierRefusal({ tier: resolvedTier, userId });
    if (refusal) {
        log.info(`[DirectChat] Tier "${String(resolvedTier).slice(0, 60)}" is not allowed for this user's groups — refused`);
        res.status(refusal.status).json({ error: refusal.error, code: refusal.code });
        return null;
    }

    // ── Conversation ownership ──
    // `conversationId` comes straight from the request body and is handed to the
    // tool dispatcher, where the notebook tools resolve it against BOTH
    // conversation tables by id alone. A caller must therefore not be able to
    // name someone else's conversation. An id that doesn't exist anywhere is
    // fine (a new conversation is created below); one that exists and belongs to
    // another user is refused.
    if (conversationId) {
        try {
            const ownerId = await agentStore.getConversationOwnerId(conversationId);
            if (ownerId && ownerId !== userId) {
                log.warn('[DirectChat] refused foreign conversationId:', { conversationId, caller: userId, owner: ownerId });
                const sse = openSse(res);
                sse.send('error', { error: 'Conversation not found' });
                sse.end();
                return null;
            }
        } catch (e) {
            // Fail closed: if we can't establish ownership we don't proceed with
            // a client-supplied conversation id.
            log.error('[DirectChat] conversation ownership check failed:', e.message);
            const sse = openSse(res);
            sse.send('error', { error: 'Could not verify the conversation. Please retry.' });
            sse.end();
            return null;
        }
    }

    // ── Subscription limit enforcement ──
    const limitOrgId = await resolveOrgId(req);
    const limitError = await checkTurnLimits(limitOrgId, resolvedTier, userId);
    if (limitError) {
        const sse = openSse(res);
        sse.send('error', { error: limitError });
        sse.end();
        return null;
    }

    // From here on the turn will run: open the stream so the client sees the
    // slow steps as they happen. The keep-alive holds it warm through the NC
    // AppAPI proxy during long, silent tool loops (BFSF-221).
    const sse = openSse(res, { heartbeat: true });
    const isAuto = resolvedTier === 'auto';
    if (isAuto) emitPhase(sse.send, 'tier_classify');
    const classifyStart = Date.now();
    // `conversationId`: `auto` keeps the conversation's earlier tier while its
    // prompt cache is warm (core/llm/tierStickiness.mts); read by this user only.
    const turnTier = await resolveTurnTier({
        modelTier: resolvedTier, message, tiers, userId, userOrgId: userOrgForTiers,
        surface: 'DirectChat', conversationId: conversationId || null,
        autoEligible: (k) => !k.startsWith('custom:') && k !== 'swarm',
    });
    if (isAuto) emitPhaseEnd(sse.send, 'tier_classify', Date.now() - classifyStart);
    if (turnTier.refusal) {
        // Unreachable after the refusal above (same rule, same groups); kept so a
        // change in resolveTurnTier cannot run a refused turn.
        sse.send('error', { error: turnTier.refusal.error, code: turnTier.refusal.code });
        sse.end();
        return null;
    }
    resolvedTier = turnTier.tier;

    // Vision override: images require a vision-capable model
    // Auto classifier only looks at text complexity — override to smart/vision tier
    // Not for Investigate: the attachment intake falls back for a model without vision (adapter.supportsVision), and
    // its role models skip a model that cannot read the turn's images (usecases/ai/directChat/research/researchRouting.mts).
    if (resolvedTier !== 'swarm' && attachments?.some(a => a.type?.startsWith('image/'))) {
        const visionTier = tiers['vision'] || tiers['smart'];
        if (visionTier?.modelId && resolvedTier !== 'vision' && resolvedTier !== 'smart') {
            const prevTier = resolvedTier;
            resolvedTier = tiers['vision'] ? 'vision' : 'smart';
            log.info(`[DirectChat] Image attached — overriding tier: ${prevTier} → ${resolvedTier} (${visionTier.modelId})`);
        }
    }

    const tier = tiers[resolvedTier] || {};
    let modelId = tier.modelId;

    if (!modelId) {
        const config = await getAIConfig();
        modelId = config.model || 'mistral-small-latest';
    }

    // Resolve provider for this model
    let config;
    let adapter;
    try {
        config = await getProviderForModel(modelId);
        adapter = getAdapter(config.providerType, (config.url || '').replace(/\/+$/, ''));
    } catch (providerErr) {
        log.error(`[DirectChat] Provider resolution failed for model "${modelId}":`, providerErr.message);
        orgHealth.problem('chat.provider_config_failed', {
            orgId: userOrgForTiers || null, source: 'directChat', req,
            meta: { modelId, tier: resolvedTier, error: providerErr },
        });
        // The stream is already open: the client renders an `error` event.
        sse.send('error', { error: PROVIDER_UNAVAILABLE, errorType: 'permanent', code: 'provider_unavailable' });
        sse.end();
        return null;
    }
    let apiKey = config.apiKey;
    let apiUrl = (config.url || '').replace(/\/+$/, '');

    log.info(`[DirectChat] Provider: ${config.providerName || 'default'} (${adapter.name})`);
    log.info(`[DirectChat] Using model: ${modelId} (tier: ${resolvedTier}${modelTier === 'auto' ? ', auto-selected' : ''})`);

    return { orgIdsForTiers, userOrgForTiers, tiers, disableSearchOnUpload, webSearchGuardPiiCategories, resolvedTier, tier, modelId, config, adapter, apiKey, apiUrl, sse };
}

module.exports = { resolveTurnSetup, checkTurnLimits };
