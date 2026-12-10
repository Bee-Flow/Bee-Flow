// @typecheck strict
// Pure payload builders for the direct-chat tool call (usecases/ai/directChat/toolExec.js): the
// dispatcher options, guardrail audit rows, usage row and egress-log
// arguments. No I/O and no SSE; toolExec.js keeps every await and send.

const { searchQueryText } = require('../../../core/webSearch/searchCall.mts');

/** @typedef {ReturnType<ReturnType<typeof import('../../../routes/ai/directChat/toolContext').createToolContextFactory>>} ToolCtx */

/**
 * The text a web-search guard checks for this tool, or null (not guarded).
 * @param {string} toolName
 * @param {{ query?: string, url?: string, find?: string, scroll_to?: string, [key: string]: unknown }} toolArgs
 */
function searchGuardText(toolName, toolArgs) {
    // Every query of a search call leaves Bee Flow, so the guard reads them all.
    return toolName === 'agent_search' ? searchQueryText(toolArgs)
        // read_url is guarded like a search: the URL (+ find) leaves Bee Flow the same way a query does.
        : toolName === 'read_url' ? [toolArgs?.url, toolArgs?.find].filter(v => typeof v === 'string' && v).join(' ')
            // web_screenshot opens the URL in the browser: its address (+ the text it scrolls to) leaves the same way.
            : toolName === 'web_screenshot' ? [toolArgs?.url, toolArgs?.scroll_to].filter(v => typeof v === 'string' && v).join(' ')
                : null;
}

/**
 * Audit row for a web-search guard hit (regex or PII).
 * @param {ToolCtx} ctx
 * @param {string} violationType
 * @param {string} categories
 * @param {string} actionTaken
 */
function searchGuardEvent(ctx, violationType, categories, actionTaken) {
    return {
        organization_id: ctx.userOrgId || null,
        user_id: ctx.userId,
        conversation_id: ctx.convId || null,
        violation_type: violationType,
        violation_categories: categories,
        direction: 'input',
        action_taken: actionTaken,
        source: 'direct',
        model: ctx.getModelId() || null,
    };
}

/**
 * Audit row for a tool block-list event, with this turn's attribution.
 * @param {ToolCtx} ctx
 * @param {Record<string, unknown>} fields
 */
function shieldGuardEvent(ctx, fields) {
    return {
        organization_id: ctx.userOrgId || null,
        user_id: ctx.userId,
        conversation_id: ctx.convId || null,
        ...fields,
        source: 'direct',
        model: ctx.getModelId() || null,
    };
}

/**
 * Options for the tool dispatcher; reads the live getters at call time.
 * @param {ToolCtx} ctx
 * @param {Record<string, unknown> | null} tierOverrides
 */
function buildDispatchOptions(ctx, tierOverrides) {
    return {
        userId: ctx.userId,
        session: ctx.req.session,
        userAuth: ctx.userAuth,
        fixedParams: tierOverrides,
        agentId: /** @type {string | null} */ (null),
        conversationId: ctx.convId,
        orgId: ctx.n8nOrgId,
        send: ctx.send,
        // Incognito: a generated image is shown once and never stored.
        incognito: ctx.incognito === true,
        nanoBananaSettings: ctx.nanoBananaSettings,
        req: ctx.req,
        attachments: ctx.attachments,
        sessionSkills: ctx.sessionSkills,
        activatedSessionSkillIds: ctx.getActivatedSessionSkillIds(),
        completedSessionSkillIds: ctx.getCompletedSessionSkillIds(),
        roundsInCurrentStep: ctx.getRoundsInCurrentStep(),
        timezone: ctx.timezone || 'Europe/Amsterdam',
        onImageGenerated: ctx.onImageGenerated,
        // The results card of a web search, kept with the answer (core/webSearch/searchCard.mts).
        onWebResults: ctx.onWebResults,
        // The surfaces of the conversation, for show_ui and MCP results with A2UI (core/conversation/a2uiTool.mts).
        a2ui: ctx.a2ui,
        onSkillsActivated: ctx.onSkillsActivated,
        // The earlier files of this conversation, for read_file / view_image
        // (core/documents/chatFiles.mts). Without them those tools find nothing.
        chatFiles: ctx.chatFiles || [],
        // The conversation as this turn holds it, this message included (list_images, core/tools/imageGenTool.js).
        conversationRows: ctx.conversationRows,
        onViewImage: ctx.onViewImage || null,
        // This turn's uploads and stored versions, for office_inspect / office_edit (integrations/officeFileTools.mts).
        ...(ctx.officeFiles ? { officeFiles: ctx.officeFiles } : {}),
        // The documents this chat may use (core/documents/aiDocumentScope.js) and the person's organisation: the source
        // of office_edit's PDF page operations and its letterhead (integrations/officePdfSources.mts).
        ...(ctx.documentScope ? { documentScope: ctx.documentScope, userOrgId: ctx.userOrgId || null } : {}),
        // The turn's resolved Privacy Shield (null: none applies): view_file_pages covers what it would replace (core/documents/pagePictures/).
        orgShield: ctx.orgShield,
    };
}

/**
 * The usage row logged for one tool call.
 * @param {ToolCtx} ctx
 * @param {string} toolName
 */
function buildUsageRow(ctx, toolName) {
    return {
        user_id: ctx.userId,
        agent_name: 'direct-chat',
        agent_type: 'chat',
        model: ctx.getModelId(),
        tool_name: toolName,
        source: 'direct_chat',
        organization_id: ctx.userOrgId || null,
        conversation_id: ctx.convId || null,
    };
}

/**
 * Arguments of logToolEgress for one tool call.
 * @param {ToolCtx} ctx
 * @param {{ toolName: string, toolArgs?: Record<string, unknown>, toolResult?: unknown, toolError?: Error | string, outboundProbe?: object, dispatchT0: number }} call
 */
function buildEgressArgs(ctx, { toolName, toolArgs, toolResult, toolError, outboundProbe, dispatchT0 }) {
    const skipPiiScan = require('../../../core/privacy/toolPiiGate').skipDestinationScan(ctx.orgShield, toolName, toolArgs);
    return {
        toolName,
        ...(skipPiiScan && { skipPiiScan }),
        toolArgs,
        result: toolResult,
        error: toolError,
        probe: outboundProbe,
        source: 'direct_chat',
        model: ctx.getModelId() || null,
        durationMs: Date.now() - dispatchT0,
        session: ctx.req?.session || null,
        ids: {
            organization_id: ctx.userOrgId || null,
            user_id: ctx.userId,
            conversation_id: ctx.convId || null,
        },
    };
}

module.exports = {
    searchGuardText,
    searchGuardEvent,
    shieldGuardEvent,
    buildDispatchOptions,
    buildUsageRow,
    buildEgressArgs,
};
