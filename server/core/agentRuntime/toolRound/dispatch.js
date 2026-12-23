// @typecheck strict
/**
 * The dispatch of one tool call that every gate let through: connection
 * lending, the probed dispatch through the unified tool dispatcher, the
 * egress row of a FAILED call, and the regex guardrail on the tool output.
 * Moved verbatim out of the per-call closure of executeToolRound
 * (../toolRoundExecutor.js); the success egress row is written later, in the
 * in-order result loop (./results.js), with the duration and lent connection
 * this module hands over.
 *
 * `deps` carries what sits in the server's large import cycle (toolPolicy,
 * the tool dispatcher, connectionResolution, integrationLogging) as lazy
 * getters, so this module stays out of the cycle and nothing loads earlier
 * than it did.
 */
const { resolveIntegration } = require('../../integrations/integrationToolMap');
const { runWithProbe, markLocal } = require('../../http/outboundProbe');
const { checkRegexPatterns } = require('../../privacy/guardrails');
const testChatMod = require('../testChat');
const { isGuestAsker } = require('../guestAsker');
const log = require('../../../telemetry/log');
const { fallback, bestEffort } = require('../../../utils/bestEffort');
const { endedRefusal } = require('../../cowork/runActivity.mts');
const { isUnattended } = require('../toolPolicy/callDecision');
const { noteMailRunToolUse } = require('../toolPolicy/mailRun.mts');

/**
 * Dispatch the call. Never throws: a failing tool becomes a blocked sentinel
 * result, and a lent connection is recorded on `rc._lentByToolCall`.
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {import('../toolRoundExecutor').ToolRoundDeps} deps
 * @param {{ toolCall: import('../toolRoundExecutor').RoundToolCall, toolName: string, toolArgs: Record<string, unknown>, fixedParams: unknown, policy: ReturnType<typeof import('./piiPolicy').resolveToolPiiPolicy> }} call
 * @returns {Promise<import('../toolRoundExecutor').ToolCallOutcome>}
 */
async function dispatchToolCall(rc, deps, { toolCall, toolName, toolArgs, fixedParams, policy }) {
    const { _toolClass, _blockCats } = policy;
    // Use unified tool dispatcher — supports integrations + components.
    // Wrap in runWithProbe so any outbound fetch via probedFetch
    // records the actual peer IP for the egress dashboard.
    // Catch per-tool exceptions so one failing tool doesn't reject the
    // whole batch — the model receives the error as a tool result and
    // can decide how to react.
    const { executeTool: dispatchTool } = deps.toolDispatcher();
    const { effUserId, lentConnection } = await resolveLending(rc, deps, { toolCall, toolName });

    // A Cowork run that was stopped, or closed meanwhile, reaches outside no more (core/cowork/runLease.mts).
    const ended = rc.messageMetadata?.coworkRun ? await endedRefusal(rc.messageMetadata.coworkRun) : null;
    if (ended) return { toolCall, toolName, toolArgs, finalToolResult: ended, blocked: true, policyReason: 'aborted' };

    const dispatchT0 = Date.now();
    // The wrapped fn NEVER throws through runWithProbe: a
    // throw would discard the probe (peer IP, TLS name)
    // and with it the audit row — a failed call whose bytes
    // had already left the box would simply not be in the ledger.
    const probed = await runWithProbe(async () => {
        const preMeta = resolveIntegration(toolName, toolArgs || {});
        if (preMeta?.isLocal) markLocal(preMeta.label || preMeta.integration);
        try {
            return {
                ok: true,
                value: await dispatchTool(toolName, toolArgs, dispatchContext(rc, { effUserId, lentConnection, fixedParams })),
            };
        } catch (err) {
            return { ok: false, error: err };
        }
    });
    const outboundProbe = probed.probe;
    // A run started by a received e-mail remembers whether it used anything outside the triggering thread: its reply
    // in the thread then goes to the owner's drafts (integrations/mailReplyGuard.js).
    if (rc.messageMetadata?.mailTrigger) {
        noteMailRunToolUse(rc.messageMetadata.mailTrigger, toolName, toolArgs, probed.result?.ok ? probed.result.value : null);
    }
    if (!probed.result?.ok) {
        const toolErr = probed.result?.error;
        log.error(`[AgentRuntime] Tool '${toolName}' threw:`, toolErr?.message || toolErr);
        const errMsg = toolErr?.message || String(toolErr);
        logFailedEgress(rc, deps, { toolCall, toolName, toolArgs, toolErr, outboundProbe, dispatchT0 });
        return {
            toolCall,
            toolName,
            toolArgs,
            finalToolResult: `[Tool '${toolName}' failed: ${errMsg}]`,
            blocked: true,
        };
    }

    return {
        toolCall,
        toolName,
        toolArgs,
        finalToolResult: outputAtDispatch(rc, probed.result.value),
        outboundProbe,
        blocked: false,
        // The egress logger runs in the results loop — a DIFFERENT
        // scope — so the dispatch duration must travel on the result
        // object like outboundProbe does. Referencing dispatchT0
        // from the loop was a silent ReferenceError inside the
        // logging try/catch: no success row was ever written.
        dispatchMs: Date.now() - dispatchT0,
        // Carry the resolved tool-PII policy out to the result loop
        // (different scope) so it can redact blocked-category PII and
        // tokenize the rest before the result is shown to the model.
        toolClass: _toolClass,
        blockCats: [..._blockCats],
    };
}

/**
 * Connection lending (GATED, default off): a shared agent run by another user
 * may borrow the OWNER's named connection for this tool (full delegation).
 * Inert — and zero DB cost — unless INTEGRATION_CONNECTION_LENDING_ENABLED is
 * set; with it off, effUserId === userId so behavior is unchanged. Never
 * overrides an explicit acting identity.
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {import('../toolRoundExecutor').ToolRoundDeps} deps
 * @param {{ toolCall: import('../toolRoundExecutor').RoundToolCall, toolName: string }} call
 */
async function resolveLending(rc, deps, { toolCall, toolName }) {
    const { userAuth, userId, agent, _lentByToolCall } = rc;
    const { mayLendOwnerConnection } = deps;
    let effUserId = userAuth?.integrationUserId || userId;
    let lentConnection = null;
    try {
        const cr = deps.connectionResolution();
        // `actAs` is the OWNER's per-app answer to "may this
        // run on my connection?", and until now nothing asked
        // it: a lend grant alone borrowed the connection for
        // every tool of that provider, so an app the owner had
        // deliberately left on "as the person asking" borrowed
        // it anyway. The whole question — including which
        // agents it may be asked of at all — lives in
        // `mayLendOwnerConnection`, because chatWithAgent has
        // to ask exactly the same one. It never throws, and
        // this block's catch already falls back to
        // bring-your-own if anything here does.
        const _mayLend = mayLendOwnerConnection(toolName, agent?.config);
        if (cr.isLendingEnabled() && !userAuth?.integrationUserId && _mayLend) {
            if (!userAuth.__runCtx) userAuth.__runCtx = await cr.runningUserContext(userId);
            const ov = await cr.resolveEffectiveIdentity({
                toolName, runningUserId: userId,
                runningUserOrgId: userAuth.__runCtx.orgId,
                runningUserGroups: userAuth.__runCtx.groups,
                ownerUserId: agent.owner_id || null,
                resourceType: 'agent', resourceId: agent.id,
            });
            if (ov) { effUserId = ov.integrationUserId; lentConnection = ov; _lentByToolCall.set(/** @type {string} */ (toolCall.id), ov); } // a dispatched call has its id
        }
    } catch (err) { fallback('core/agentRuntime/toolRound/dispatch:resolveLending', err); /* fail closed to bring-your-own */ }
    return { effUserId, lentConnection };
}

/**
 * The context the unified tool dispatcher runs this call with.
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {{ effUserId: string, lentConnection: import('../toolRoundExecutor').LentConnection | null, fixedParams: unknown }} who
 */
function dispatchContext(rc, { effUserId, lentConnection, fixedParams }) {
    const { onEvent, userAuth, userId, agent, conversation, messageMetadata, onSkillsActivated } = rc;
    return {
        userId: effUserId,
        // The person who actually asked, never
        // an acting or borrowed identity.
        // `effUserId` above is the INTEGRATION
        // identity: the Support inbox's
        // operator (userAuth.integrationUserId)
        // or a lent connection's owner. That is
        // right for an OAuth token and wrong
        // for anything that decides which ROWS
        // somebody may see — a datatable read
        // keyed on it would answer as the
        // operator while the asker watches.
        // Tools that make access decisions of
        // their own read this one.
        askerUserId: userId,
        // "Test as · group X" (A1c). Only the
        // KB door reads it, and only to take
        // bases away; it is not an identity
        // and it never reaches a permission,
        // an entitlement or a connection.
        testAs: messageMetadata.testAs || null,
        session: userAuth?.session,
        userAuth,
        // Automation/cowork runs set this: there is no one
        // present to approve an email draft, so a
        // composed mail must actually go out instead of
        // parking forever. Absent (normal chat) it stays
        // false and the draft-preview flow is unchanged.
        autoSend: !!messageMetadata.autoSend,
        // Preserve existing scheduled integrations. The custom runner applies
        // unattended restrictions to Zenvoices after loading the installation.
        unattended: false,
        scheduled: isUnattended(messageMetadata),
        // The mail that started this run (core/cowork/mailTriggerRun.mts), set by the server only: the
        // reply-in-thread tools read the thread they may answer in from here, never from their arguments.
        mailTrigger: messageMetadata.mailTrigger || null,
        // A Cowork run (core/cowork/runActivity.mts), set by the server only: the review tool writes its request here.
        coworkRun: messageMetadata.coworkRun || null,
        fixedParams: fixedParams,
        agentId: agent.id,
        // This path holds a call on 'ask' until the
        // person approved it, so the dispatcher may
        // run an automation granted on 'ask' — when
        // the person is somebody signed in. A visitor
        // of a public embed approving the owner's
        // automation is nobody's approval, so for a
        // guest the layer is not vouched for.
        confirmLayer: !isGuestAsker({ userId }),
        conversationId: conversation.id,
        // The earlier files of this conversation (read_file / view_image):
        // the stored rows of the conversation the turn runs in, nothing else.
        chatFiles: require('../../documents/chatFiles.mts').collectChatFiles(conversation.messages, userId, { trusted: true }),
        // The conversation as this turn holds it, this message included: list_images gives its pictures a ref
        // (core/tools/imageGenTool.js). An agent chat's rows are not in the direct chats' table.
        conversationRows: () => rc.durableMessages,
        // view_image, a web screenshot, browse_web's kept shots: the picture goes
        // on this turn's prompt copy of the user message (a new object in the
        // slot; the durable row stays as it is). Only for a model that takes
        // images, the same test that offers view_image (chatStream/turnPrepare.js):
        // without it the tool says the model cannot see the picture.
        onViewImage: require('../modelVision').modelSupportsVisionById(rc.modelToUse)
            ? (/** @type {import('../../documents/chatFiles.mts').ImagePart} */ part, /** @type {string} */ name) => {
                require('../../documents/chatFilesPrompt.mts').addImageToLatestUserMessage(rc.messages, part, name);
            }
            : null,
        send: onEvent,
        req: messageMetadata.req || null,
        // BFSF-254: browser timezone (used by calendar
        // tools; already in the "Now:" prompt line).
        timezone: messageMetadata.timezone || null,
        nanoBananaSettings: messageMetadata.nanoBananaSettings || null,
        // The tool already sent the image to the client; here it is only kept
        // for the answer (where it is stored, its reference and its name, not the bytes).
        onImageGenerated: (/** @type {Record<string, unknown>} */ data) => {
            if (typeof data.url === 'string') {
                rc._images.push({
                    url: data.url, mimeType: data.mimeType ?? null,
                    ...(typeof data.ref === 'string' ? { ref: data.ref } : {}),
                    ...(typeof data.filename === 'string' && data.filename ? { filename: data.filename } : {}),
                });
            }
        },
        // A web search's results card (core/webSearch/searchCard.mts): kept for the stored answer and shown live.
        onWebResults: require('../../webSearch/searchCard.mts').webResultsReceiver(
            /** @type {import('../../webSearch/searchCard.mts').WebSearchCard[]} */ (messageMetadata._webSearches ??= []),
            (/** @type {import('../../webSearch/searchCard.mts').WebSearchCard} */ search) => onEvent?.('web_results', { search })),
        incognito: messageMetadata.incognito === true,
        // The surfaces of the conversation, for show_ui and MCP results with A2UI (core/conversation/a2uiTool.mts).
        // With the rich visuals the tool stack offered (show_visual, MCP Apps Views; core/conversation/a2uiVisual.mts).
        a2ui: Object.assign(require('../../conversation/a2uiTool.mts').createA2uiTurn(
            messageMetadata._a2uiOffered === true, () => messageMetadata._a2uiRows ?? conversation.messages,
            /** @type {{ state?: import('../../../shared/a2ui/index.mjs').A2uiState | null }} */ (messageMetadata._a2uiHeld ??= {})),
        { richVisuals: messageMetadata._richVisualsOffered === true }),
        // Org context — activate_skill (and other org-scoped
        // tools) need it; it must be set even when no lent
        // connection overrides it below, or dynamic-skill activation
        // silently breaks on the agent streaming path.
        orgId: messageMetadata.orgId || agent.organization_id || null,
        // KB query log: where the kb_search tool registers the handle of its search; the turn loop
        // finishes it with the final answer.
        queryLog: { carrier: rc._kbSources, channel: 'agent_chat' },
        // Per-chat memory controls, for memory_search / memory_remember.
        memoryReadEnabled: messageMetadata.memoryReadEnabled,
        memoryWriteEnabled: messageMetadata.memoryWriteEnabled,
        // Skill-scoped app enablement: lets activate_skill
        // widen the integration toolbelt mid-conversation.
        onSkillsActivated,
        ...(lentConnection ? { orgId: lentConnection.integrationOrgId, lentConnection } : {}),
    };
}

/**
 * Failed calls get an egress row too — with status. Never fails the turn.
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {import('../toolRoundExecutor').ToolRoundDeps} deps
 * @param {{ toolCall: import('../toolRoundExecutor').RoundToolCall, toolName: string, toolArgs: Record<string, unknown>, toolErr: Error, outboundProbe: Awaited<ReturnType<typeof import('../../http/outboundProbe').runWithProbe>>['probe'], dispatchT0: number }} call
 */
function logFailedEgress(rc, deps, { toolCall, toolName, toolArgs, toolErr, outboundProbe, dispatchT0 }) {
    const { userAuth, userId, agent, agentId, conversation, modelToUse, messageMetadata, _lentByToolCall } = rc;
    try {
        const { logToolEgress } = deps.integrationLogging();
        const _lentErr = _lentByToolCall.get(/** @type {string} */ (toolCall.id)) || null; // a dispatched call has its id
        logToolEgress({
            toolName,
            toolArgs,
            error: toolErr,
            probe: outboundProbe,
            source: testChatMod.usageSourceFor(messageMetadata, 'agent_stream'),
            isDryRun: testChatMod.isDryRunTurn(messageMetadata),
            model: modelToUse,
            durationMs: Date.now() - dispatchT0,
            session: userAuth?.session || null,
            ids: {
                organization_id: agent.organization_id || null,
                user_id: userId,
                agent_id: agentId,
                agent_name: agent.name,
                conversation_id: conversation?.id || null,
                acting_user_id: _lentErr ? _lentErr.integrationUserId : null,
                connection_id: _lentErr ? _lentErr.connectionId : null,
                grant_id: _lentErr ? _lentErr.grantId : null,
            },
        });
    } catch (err) { bestEffort('core/agentRuntime/toolRound/dispatch:logFailedEgress', err); /* never fail the turn on logging */ }
}

/**
 * Live policies are checked after all calls have settled, before output is
 * exposed. A fixed policy can check the result immediately.
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {unknown} result
 */
function outputAtDispatch(rc, result) {
    return rc.resolveToolPrivacy ? result : guardToolOutput(rc.regexConfig, result);
}

/**
 * Regex Guardrails — Tool Output scope.
 * @param {import('../toolRoundExecutor').RoundRegexConfig} regexConfig
 * @param {unknown} toolResult
 */
function guardToolOutput(regexConfig, toolResult) {
    if (!(regexConfig?.enabled && regexConfig?.scope?.toolOutput)) return toolResult;
    const matches = checkRegexPatterns(JSON.stringify(toolResult), regexConfig.rulesWithNames);
    if (matches.length === 0) return toolResult;
    const ruleNames = matches.map(m => m.ruleName).join(', ');
    log.info(`[RegexGuard] Tool output violated rules: ${ruleNames}`);
    return `[Tool output redacted - contains ${ruleNames} content]`;
}

module.exports = { dispatchToolCall, guardToolOutput };
