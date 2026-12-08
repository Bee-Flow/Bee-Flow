// @typecheck strict
/**
 * What a streaming turn RUNS ON: which agent row, which model and provider,
 * which tools, which conversation — and the shared-thread turn lock.
 *
 * Moved verbatim out of chatStream.js; the caller destructures the bundle back
 * into its own bindings. Nothing here streams or persists: this phase only
 * answers "what is this turn made of", and it is also where the three preview
 * confirmations go out on the wire (`test_chat`, `test_sandbox`, `test_as`) —
 * the runtime says what it actually loaded, never what the client asked for.
 */
const { getAIConfig, getProviderForModel } = require('../../aiAgent');
const agentStore = require('../../../stores/agentStore');
const testChatMod = require('../testChat');
const { resolveAgentModelWithTier } = require('../modelResolver');
const { assembleToolStack } = require('../toolStackAssembly');
const { setupSharedThreadTurnLock } = require('../sharedThread');
const { agentTurnConversation, conversationNotFound } = require('../../conversation/agentTurnConversation.mts');
const { resolveTurnProvider } = require('./turnProvider.mts');
const log = require('../../../telemetry/log');
const { autoTierSource } = require('../../llm/tierStickiness.mts');
const { bestEffort } = require('../../../utils/bestEffort');
const { emitPhase, emitPhaseEnd } = require('../phaseEvents');

/**
 * Run one setup step under a named phase on the activity line.
 * @template T
 * @param {import('./turnState').OnEvent | undefined} onEvent
 * @param {string} stage
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
async function underPhase(onEvent, stage, run) {
    // emitPhase skips a missing sink and never lets a failing one break the turn.
    const send = (/** @type {string} */ event, /** @type {Record<string, unknown>} */ data) => onEvent?.(event, data);
    emitPhase(send, stage);
    const t0 = Date.now();
    try {
        return await run();
    } finally {
        emitPhaseEnd(send, stage, Date.now() - t0);
    }
}

/**
 * @param {{ agentId: string, userId: string, userMessage: string, userAuth: import('./turnState').UserAuth, onEvent: import('./turnState').OnEvent, messageMetadata: import('./turnState').MessageMetadata, _pendingTurnReleases: Map<string, () => Promise<void>>, _turnCallId: string | null }} opts
 */
async function setupTurn({ agentId, userId, userMessage, userAuth, onEvent, messageMetadata, _pendingTurnReleases, _turnCallId }) {
    // The runtime projection: published config/system_prompt once the agent
    // has a published version, the live concept otherwise (A1 concept/live).
    //
    // A TESTCHAT (A4) inverts exactly that, on purpose: `useDraft` loads the
    // CONCEPT, because testing is what you do to the thing you are making.
    // R2's AI-step takes the published config for the opposite reason — a
    // automation must keep running what was shipped. The difference is deliberate
    // and it is REPORTED (`test_chat` below), never assumed: someone who tests
    // their concept while looking at the published agent tests something other
    // than what runs.
    const _isTestChat = testChatMod.isTestChat(messageMetadata);
    let agent = await agentStore.getForRuntime(agentId, { useDraft: _isTestChat });

    if (!agent) {
        throw new Error('Agent not found');
    }

    if (_isTestChat) {
        // Which agent did this turn actually exercise? Straight off the row
        // that was loaded, never off what the request asked for.
        try { onEvent?.('test_chat', { active: true, ...testChatMod.testChatConfigInfo(agent) }); }
        catch (err) { bestEffort('core/agentRuntime/chatStream/turnSetup:setupTurn', err); /* never take the turn down over telemetry */ }
    }

    // Get global config for guardrails and defaults
    const globalConfig = await getAIConfig();

    // Get the model to use - supports tier-based selection (tier:auto, tier:fast, etc.)
    // If client provided a modelTier override (e.g. retry with different model), use it
    const effectiveAgentModel = messageMetadata?.modelTier ? `tier:${messageMetadata.modelTier}` : agent.model;
    // `auto` in a conversation keeps the tier of its previous turn while the
    // prompt cache is warm (core/llm/tierStickiness.mts); unattended runs that
    // continue a conversation (mail triggers, Cowork follow-ups) included.
    const stickyConversationId = messageMetadata.ephemeral === true ? null : (messageMetadata.conversationId || null);
    const resolveModel = () => resolveAgentModelWithTier(effectiveAgentModel, userMessage, { ...globalConfig, organizationId: agent.organization_id, userOrgId: messageMetadata?.userOrgId }, { userId, session: userAuth?.session, conversationId: stickyConversationId });
    // Auto (and a model that is not a tier, which resolves as auto) is classified: "Selecting best model…".
    const classifies = !effectiveAgentModel || effectiveAgentModel === 'tier:auto' || !effectiveAgentModel.startsWith('tier:');
    const { modelId: modelToUse, tierKey } = classifies ? await underPhase(onEvent, 'tier_classify', resolveModel) : await resolveModel();
    // Set here, never taken from the request: the usage rows of this turn
    // record the tier, and the next `auto` turn starts from it.
    messageMetadata.turnTier = { tierKey, source: autoTierSource(effectiveAgentModel) };

    // Get the correct provider config for this model; none: the member reads why, as in a plain chat.
    const config = await resolveTurnProvider(modelToUse, { getProviderForModel });
    log.info(`[AgentRuntime] Streaming with model: ${modelToUse} from provider: ${config.providerName || 'default'}`);

    // Tool stack — assembled in ./toolStackAssembly (integration + skill-scoped
    // tools, set_reminder/set_ai_task builtins, per-tool fixed params).
    // `tools` stays a live array: the agentic loop re-reads it every iteration
    // and onSkillsActivated pushes freshly-enabled integration tools into it.
    let { tools, disableExternalTools, effectiveTier, isStandardTier, activatedSkillIds, skillApps, n8nOrgId, baseIntegrationToolNames, toolParamsMap, unattended, sandboxWithheld } = await underPhase(onEvent, 'loading_tools', () => assembleToolStack({ agent, agentId, userId, userAuth, messageMetadata }));

    // A test-set run (messageMetadata.testSandbox) needs to know WHICH tools
    // the sandbox took away, or a test expecting one reads as "the agent
    // refused to use it". Fires only on that path — normal chat never sets the
    // flag, so no client has to learn this event.
    if (Array.isArray(sandboxWithheld) && sandboxWithheld.length > 0) {
        try { onEvent?.('test_sandbox', { withheld: sandboxWithheld }); } catch (err) { bestEffort('core/agentRuntime/chatStream/turnSetup:setupTurn#2', err); /* never take the turn down over telemetry */ }
    }

    // "Test as · group X" (A1c). The client must not label a turn from what it
    // SENT: a simulation the runtime could not read shows no knowledge at all,
    // and saying so on the wire is the difference between a narrowed preview
    // and a normal answer wearing a group's name.
    if (messageMetadata.testAs) {
        const { coerceTestAs, audienceForTestAs } = require('../testAs');
        const _sim = coerceTestAs(messageMetadata.testAs);
        try {
            // The audience half of the same question: could a member of that
            // group open this agent at all? Reported, never enforced — the
            // editor is allowed to preview an agent that group cannot reach,
            // they just should not have to guess that that is what they did.
            // The org set is the asker's own; for a group that carries its
            // own organisation (all of them, bar the seeded global two) it is
            // not consulted.
            const _aud = _sim && _sim.groupId
                ? audienceForTestAs(agent, messageMetadata.testAs, {
                    orgIds: new Set(/** @type {string[]} */ ([messageMetadata.orgId].filter(Boolean))),
                })
                : null;
            onEvent?.('test_as', _sim && _sim.groupId
                ? { active: true, groupId: _sim.groupId, groupName: _sim.groupName || null, audience: _aud }
                : { active: false, unreadable: true });
        } catch (err) { bestEffort('core/agentRuntime/chatStream/turnSetup:setupTurn#3', err); /* never take the turn down over telemetry */ }
    }

    // Get or create conversation - use specific conversationId if provided
    // For ephemeral chats (embed), skip database persistence entirely
    const isEphemeral = messageMetadata.ephemeral === true;
    // Set by the server only (core/cowork/agentScheduleRun.js): the thread of a Cowork run is not a chat.
    const conversationOrigin = messageMetadata.conversationOrigin === 'cowork' ? 'cowork' : null;
    let conversation;
    if (isEphemeral) {
        // Use a dummy in-memory conversation — no database writes.
        //
        // The id is STABLE across the turns of one ephemeral session as soon as the
        // client sends a session key (`testChat.ephemeralConversationId`). With the old
        // `ephemeral-<Date.now()>` every TURN got its own id, and then
        // `usageStore.getTestChatCounts` — `COUNT(DISTINCT conversation_id)` — counted turns
        // instead of conversations.
        conversation = {
            id: testChatMod.ephemeralConversationId({
                sessionKey: messageMetadata.ephemeralKey,
                userId, agentId,
            }),
            agent_id: agentId, user_id: userId, messages: [],
        };
    } else if (messageMetadata.conversationId) {
        // Use the specific conversation: one of this agent that the caller owns or may
        // read in a project (core/conversation/agentTurnConversation.mts). Any other id
        // is the 404 of an unknown conversation; a Cowork run starts a fresh thread instead.
        const verdict = await agentTurnConversation({ conversationId: messageMetadata.conversationId, agentId, userId });
        if (verdict === 'refused' && !conversationOrigin) throw conversationNotFound();
        // restore:false — keep [person_N]/[email_N] tokens in the history we hand
        // to the LLM on follow-up turns so PII never re-leaks into the model
        // context. UI fetch paths still default to restore:true so users see
        // their original values.
        conversation = verdict === 'refused' ? null
            : await agentStore.getConversationById(messageMetadata.conversationId, userAuth.encryptionKey, { restore: false });
        if (!conversation) {
            // If conversation doesn't exist, create a new one. A Cowork run gets a fresh thread of its own:
            // falling back to the agent's latest chat would write the run into a conversation the person had.
            conversation = conversationOrigin
                ? await agentStore.createNewConversation(agentId, userId, { origin: conversationOrigin })
                : await agentStore.getOrCreateConversation(agentId, userId, userAuth.encryptionKey);
        }
    } else {
        // No conversationId provided - create a new conversation (a Cowork run's is marked, so no chat list shows it)
        conversation = await agentStore.createNewConversation(agentId, userId, { origin: conversationOrigin });
    }

    // ── Shared project thread: permission + turn lock ────────────
    // Resolved in ./sharedThread; the release callback is parked with the
    // wrapper (via _pendingTurnReleases), which owns the one `finally` every
    // completion branch of this function passes through.
    const { _sharedThread } = await setupSharedThreadTurnLock({ conversation, isEphemeral, userId, _pendingTurnReleases, _turnCallId });

    return {
        _isTestChat, agent, globalConfig, modelToUse, config,
        tools, disableExternalTools, effectiveTier, isStandardTier, activatedSkillIds,
        skillApps, n8nOrgId, baseIntegrationToolNames, toolParamsMap, unattended, sandboxWithheld,
        isEphemeral, conversation, _sharedThread,
    };
}

module.exports = { setupTurn };
