// @typecheck strict
/**
 * Everything a turn does ONCE, before its first round, in pipeline order:
 * ./turnSetup, the project context, ./turnHistory, ./turnPreflight and the
 * ./skillActivation handler. The result is one flat bag of the bindings the
 * loop in ./turnLoop reads.
 */

/**
 * Add read_attachment to the turn's live tool list when the stored
 * conversation holds a file to read.
 * @param {import('./turnState').ToolDef[]} tools
 * @param {{ messages?: unknown } | null | undefined} conversation
 * @param {string} userId
 */
function offerChatFiles(tools, conversation, userId) {
    const { collectChatFiles, readAttachmentTool, READ_ATTACHMENT_TOOL_NAME } = require('../../documents/chatFiles.mts');
    const files = collectChatFiles(conversation?.messages, userId, { trusted: true });
    if (files.length === 0 || !Array.isArray(tools)) return;
    if (tools.some(t => t?.function?.name === READ_ATTACHMENT_TOOL_NAME)) return;
    tools.push(/** @type {import('./turnState').ToolDef} */ (readAttachmentTool(files)));
}

/**
 * `phases` carries the phase functions themselves ({ setupTurn,
 * resolveProjectContext, assembleTurnHistory, runTurnPreflight,
 * createSkillActivationHandler }), handed in by ./turnLoop: they sit in the
 * server's large import cycle, which this module stays out of.
 * @param {Parameters<typeof import('./turnSetup').setupTurn>[0] & { historyOverride: import('./turnState').ChatMessage[] | null }} turn
 * @param {{ setupTurn: typeof import('./turnSetup').setupTurn, resolveProjectContext: typeof import('../contextEnrichment').resolveProjectContext, assembleTurnHistory: typeof import('./turnHistory').assembleTurnHistory, runTurnPreflight: typeof import('./turnPreflight').runTurnPreflight, createSkillActivationHandler: typeof import('./skillActivation').createSkillActivationHandler }} phases
 */
async function prepareTurn({ agentId, userId, userMessage, userAuth, onEvent, historyOverride, messageMetadata, _pendingTurnReleases, _turnCallId }, phases) {
    const { setupTurn, resolveProjectContext, assembleTurnHistory, runTurnPreflight, createSkillActivationHandler } = phases;
    // Which agent row, which model and provider, which tools, which
    // conversation — and the shared project thread's turn lock. See
    // ./turnSetup; the release callback is parked with the wrapper (via
    // _pendingTurnReleases), which owns the one `finally` every completion
    // branch of the turn passes through.
    const _setup = await setupTurn({ agentId, userId, userMessage, userAuth, onEvent, messageMetadata, _pendingTurnReleases, _turnCallId });
    const {
        agent, globalConfig, modelToUse, config, disableExternalTools, isStandardTier,
        activatedSkillIds, skillApps, baseIntegrationToolNames, conversation, isEphemeral,
        _sharedThread,
    } = _setup;

    // Assign new conversation to project if projectId provided — validated and
    // resolved in ../contextEnrichment.
    const { extractMemoriesEnabled, validProjectId, validProject } = await resolveProjectContext({ userId, messageMetadata, conversation, isEphemeral });

    // The two message arrays — prompt shape vs durable history — plus the
    // current user turn, the attachment replay and (opt-in) compaction. See
    // ./turnHistory, which also owns `persistDurable`, the single point of
    // truth for what gets persisted.
    const _history = await assembleTurnHistory({
        agent, userId, userMessage, userAuth, messageMetadata, modelToUse,
        conversation, isEphemeral, historyOverride, onEvent, _sharedThread,
    });
    const { userSave, promptUserMsg, messages } = _history;

    // The earlier files of this conversation can be read back in full
    // (read_attachment, core/documents/chatFiles.mts): the history replay
    // above points the model at it when part of a file is left out.
    offerChatFiles(_setup.tools, conversation, userId);

    // The shield, the prompt halves, the guardrails, the outbound DLP verdict,
    // the un-tokenising event wrapper and the project/KB injection — see
    // ./turnPreflight. Two bindings come back REBOUND rather than merely
    // reported: `tools` (an org policy can drop web search for this turn) and
    // `onEvent` (every event from here on goes through the un-tokeniser).
    const _preflight = await runTurnPreflight({
        agent, agentId, userId, userMessage, userAuth, messageMetadata, globalConfig,
        config, modelToUse, conversation, messages, tools: _setup.tools, validProjectId, validProject,
        isStandardTier, onEvent, userSave, promptUserMsg,
    });

    // Skill activation → mid-loop tool refresh (./skillActivation). Built here,
    // after the preflight, because it closes over the FINAL `tools` array and
    // the un-tokenising `onEvent`: the preflight may have replaced both.
    const onSkillsActivated = createSkillActivationHandler({
        agent, agentId, userId, userAuth, messageMetadata, onEvent: _preflight.onEvent,
        conversation, isEphemeral, tools: _preflight.tools, disableExternalTools,
        skillApps, activatedSkillIds, baseIntegrationToolNames,
    });

    return {
        ..._setup,
        ..._history,
        ..._preflight,
        extractMemoriesEnabled, validProjectId, validProject, onSkillsActivated,
    };
}

module.exports = { prepareTurn, offerChatFiles };
