// @typecheck strict
'use strict';
/**
 * A web search run by a chat that dispatches it itself (webpage chat, notebook
 * chat), with the same egress row every other tool call gets.
 *
 * Those two chats call executeAgentSearchTool directly rather than through the
 * tool dispatcher, so its chokepoint never saw them: the search provider got
 * the query and the ledger said nothing. The call runs in its own capture
 * context, the row is written whether it succeeded or threw, and the search's
 * own result or throw reaches the caller unchanged.
 */

function defaultDeps() {
    return {
        captureCall: require('../core/http/captureCall').captureCall,
        logToolEgress: require('../core/integrations/integrationLogging').logToolEgress,
        // The provider-aware entry (node-search, the search service, and the
        // node-search fallback), the same one the tool dispatcher runs for
        // direct chat: calling executeAgentSearchTool here hardwired the GPU
        // service and failed on a CPU-only install.
        executeAgentSearchTool: require('./agentSearchTools').executeWebSearch,
        executeReadUrlTool: require('./readUrlTools').executeReadUrlTool,
        now: Date.now,
    };
}

/**
 * @param {string} toolName
 * @param {Record<string, unknown>} toolArgs
 * @param {{ source: string, ids: object, onResults?: import('../core/webSearch/searchCard.mts').OnWebResults }} egress  row attribution
 * @param {Partial<ReturnType<typeof defaultDeps>>} [deps]  test seam: a test hands over the functions its call reaches
 */
async function runAgentSearchWithEgress(toolName, toolArgs, egress, deps = defaultDeps()) {
    // A test hands over the functions its call reaches; everything this call reads is among them.
    const d = /** @type {ReturnType<typeof defaultDeps>} */ (deps);
    const t0 = d.now();
    // read_url ships with the search tools, so these chats offer it too.
    const run = await d.captureCall(() => {
        if (toolName === 'read_url') return d.executeReadUrlTool(toolName, toolArgs);
        return egress.onResults
            ? d.executeAgentSearchTool(toolName, toolArgs, { onResults: egress.onResults })
            : d.executeAgentSearchTool(toolName, toolArgs);
    });
    d.logToolEgress({
        toolName,
        toolArgs,
        result: run.ok ? run.value : null,
        error: run.ok ? null : (egress.onResults ? 'web_tool_failed' : run.error),
        probe: run.probe,
        source: egress.source,
        durationMs: d.now() - t0,
        ids: /** @type {Record<string, unknown>} */ (egress.ids || {}),
    });
    if (!run.ok) throw run.error;
    return run.value;
}

module.exports = { runAgentSearchWithEgress };
