// @typecheck strict
/**
 * Everything a turn does ONCE, before its first round, in pipeline order:
 * ./turnSetup, the project context, ./turnHistory, ./turnPreflight and the
 * ./skillActivation handler. The result is one flat bag of the bindings the
 * loop in ./turnLoop reads.
 */

/**
 * Does this turn read earlier files on demand? Only when the model can call
 * tools; one that cannot keeps the full replay (../historyHydrator.js).
 * @param {{ providerType?: string | null } | null | undefined} config
 * @param {string} modelToUse
 * @param {unknown} tools
 */
function filesOnDemandFor(config, modelToUse, tools) {
    const { modelTakesTools } = require('../../documents/chatFilesPrompt.mts');
    return Array.isArray(tools) && modelTakesTools(config?.providerType, modelToUse);
}

/**
 * Add read_file (and view_image, for a model that sees images) to the turn's
 * live tool list when the stored conversation holds a file, and return the
 * list of those files for the volatile prompt ('' when there is nothing).
 * @param {import('./turnState').ToolDef[]} tools
 * @param {{ messages?: unknown } | null | undefined} conversation
 * @param {string} userId
 * @param {{ filesOnDemand?: boolean, vision?: boolean }} [opts]
 * @returns {string}
 */
function offerChatFiles(tools, conversation, userId, { filesOnDemand = false, vision = false } = {}) {
    const { collectChatFiles, chatFileTools } = require('../../documents/chatFiles.mts');
    const { filesManifest } = require('../../documents/chatFilesPrompt.mts');
    const files = collectChatFiles(conversation?.messages, userId, { trusted: true });
    if (!filesOnDemand || files.length === 0 || !Array.isArray(tools)) return '';
    const offered = new Set(tools.map(t => t?.function?.name));
    for (const tool of chatFileTools(files, { vision })) {
        if (!offered.has(tool.function.name)) tools.push(/** @type {import('./turnState').ToolDef} */ (tool));
    }
    return filesManifest(files, { vision, listImages: offered.has('list_images') });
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
    // A model that takes tools reads earlier files on demand: the history
    // keeps a stub where each was attached, the volatile prompt lists them and
    // read_file / view_image read them (core/documents/chatFiles.mts).
    const filesOnDemand = filesOnDemandFor(config, modelToUse, _setup.tools);
    const _history = await assembleTurnHistory({
        agent, userId, userMessage, userAuth, messageMetadata, modelToUse,
        conversation, isEphemeral, historyOverride, onEvent, _sharedThread, filesOnDemand,
    });
    const { userSave, promptUserMsg, messages } = _history;

    const vision = filesOnDemand && require('../modelVision').modelSupportsVisionById(modelToUse);
    const filesList = offerChatFiles(_setup.tools, conversation, userId, { filesOnDemand, vision });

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

    // The list of earlier files rides the volatile half: the same text every
    // turn until a file is added, and the cached half stays as it is.
    if (filesList) _preflight.volatileSystemPrompt += filesList;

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

module.exports = { prepareTurn, offerChatFiles, filesOnDemandFor };
