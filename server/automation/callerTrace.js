// @typecheck strict
/**
 * Who started an automation as a tool, and the runner options that record it
 * (handoff 5). Shared by the agent-callable automations (agentCallableTools.js)
 * and the Reusable Steps used as chat tools (stepChatTools.js).
 */

/**
 * Who is starting an automation as a tool, from the dispatch context.
 *
 * `callerAgentId` is set by an AI step that runs on an agent (execAi passes it
 * under its own key, never as `agentId`, which would switch on agent-scoped
 * tools); a chat agent's own `agentId` counts as well. `runScope` is present
 * when the call comes from inside an automation run.
 * @param {CallCtx | null | undefined} ctx
 * @returns {CallerTrace}
 */
function callerTraceOf(ctx) {
    const c = ctx || {};
    const runScope = c.runScope && typeof c.runScope === 'object' ? c.runScope : null;
    return {
        callerAgentId: c.callerAgentId || c.agentId || null,
        callerConversationId: c.callerConversationId || c.conversationId || null,
        callerRunId: (runScope && runScope.runId) || null,
        callerRootRunId: (runScope && (runScope.rootRunId || runScope.runId)) || null,
    };
}

/**
 * The runner options that record who started the automation (handoff 5).
 *
 * The caller's RUN is deliberately not written into parent_run_id /
 * root_run_id: those mean "the run this one replays" and "the journey this
 * leg belongs to". The resume path walks parent_run_id to replay step rows,
 * and the run lists hide every row whose root_run_id is not its own id, so a
 * cross-automation link there would replay another automation's steps and hide this
 * run from its own history. The chain lives in the call frame
 * (automationCallDepth.js) until the schema has a column of its own for it.
 * @param {{ callerAgentId: string | null, callerConversationId: string | null, callerRunId?: string | null }} trace
 * @param {CallCtx | null | undefined} ctx
 * @returns {{ callerAgentId: string | null, callerConversationId: string | null, startedByUserId?: string }}
 */
function runnerTraceOptions(trace, ctx) {
    // The person who asked, never an acting or borrowed integration identity
    // (`userId` may be one); the dispatcher passes the asker under its own key.
    const asker = (ctx && (ctx.askerUserId || ctx.userId)) || null;
    return {
        callerAgentId: trace.callerAgentId,
        callerConversationId: trace.callerConversationId,
        // Whenever a person asked (chat, voice, a call without a conversation id),
        // they are recorded; a missing conversation id must not erase them. Inside
        // an automation run (callerRunId) the owner is already the run's user and
        // nobody asked, so nothing is added.
        ...(asker && !trace.callerRunId ? { startedByUserId: asker } : {}),
        // Inside a run on its starter's own connections, nothing "asked": the
        // starter is the person the nested automation acts for.
        ...(trace.callerRunId && ctx && ctx.connectionsCallerUserId ? { startedByUserId: ctx.connectionsCallerUserId } : {}),
    };
}

module.exports = { callerTraceOf, runnerTraceOptions };

/**
 * @typedef CallCtx  the dispatch context a caller builds
 * @property {string | null} [callerAgentId]
 * @property {string | null} [agentId]
 * @property {string | null} [callerConversationId]
 * @property {string | null} [conversationId]
 * @property {{ runId?: string, rootRunId?: string } | null} [runScope]
 * @property {string | null} [askerUserId]
 * @property {string | null} [userId]
 * @property {string | null} [connectionsCallerUserId]
 */

/**
 * @typedef {{ callerAgentId: string | null, callerConversationId: string | null, callerRunId: string | null, callerRootRunId: string | null }} CallerTrace
 */
