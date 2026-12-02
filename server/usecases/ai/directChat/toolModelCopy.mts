/**
 * A tool result as the chat model reads it. Bulky or client-only fields stay out: the full
 * content already went to the client over SSE, so the model reads a compact confirmation.
 *
 *   compactToolResultForLLM(result)   workspace updates become their message; office_edit's
 *                                     version card (`file` with `officeOf`) is left out, the chat
 *                                     shows it (./toolResultEvents.js); a failed notebook write
 *                                     drops its revert content
 *   modelCopyOf(result, streamed)     that, as the string the tool message carries
 */

type ToolResult = Record<string, unknown>;

export function compactToolResultForLLM(toolResult: unknown): unknown {
    if (typeof toolResult !== 'object' || !toolResult) return toolResult;
    const result = toolResult as ToolResult;
    if (result._action === 'workspace_update' && result.message) return { action: 'notebook_updated', message: result.message };
    const file = result.file as { officeOf?: unknown } | null | undefined;
    if (file && typeof file === 'object' && file.officeOf) {
        const { file: _card, ...rest } = result;
        return rest;
    }
    if (result._nbWriteFailed) {
        const { _nbWriteFailed, _revertContent, ...rest } = result;
        return rest;
    }
    return result;
}

/**
 * The tool result as the model reads it, compacted. The two rounds encode a text result
 * differently: the pre-check round passes it through as it is, the streamed round parses it
 * (or wraps it as `{ result }`) so it is not encoded twice.
 */
export function modelCopyOf(toolResult: unknown, streamed: boolean): string {
    if (!streamed) return typeof toolResult === 'string' ? toolResult : JSON.stringify(compactToolResultForLLM(toolResult));
    let resultObj = toolResult;
    if (typeof toolResult === 'string') {
        try { resultObj = JSON.parse(toolResult); } catch { resultObj = { result: toolResult }; }
    }
    return JSON.stringify(compactToolResultForLLM(resultObj));
}
