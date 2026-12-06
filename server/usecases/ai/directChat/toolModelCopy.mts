/**
 * A tool result as the chat model reads it. Bulky or client-only fields stay out: the full
 * content already went to the client over SSE, so the model reads a compact confirmation.
 *
 *   compactToolResultForLLM(result)   workspace updates become their message; office_edit's
 *                                     version card (`file` with `officeOf`) is left out, the chat
 *                                     shows it (./toolResultEvents.js); a failed notebook write
 *                                     drops its revert content
 *   modelCopyOf(result, streamed)     that, as the string the tool message carries, cut at the
 *                                     agent runtime's cap (core/agentRuntime/toolRound/toolContent.js)
 *                                     so one oversize result cannot fill the context window
 *
 * A spreadsheet write's undo payload (`_sheetEdit`, every changed cell before and after) is for the
 * open editor only (./toolExecSteps.js sends it with `document_update`): never in the model copy.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { truncateToolContent } = nodeRequire('../../../core/agentRuntime/toolRound/toolContent') as { truncateToolContent: (s: string) => string };
const { askFormModelCopy } = nodeRequire('../../../core/conversation/askForm.mts') as typeof import('../../../core/conversation/askForm.mts');

type ToolResult = Record<string, unknown>;

export function compactToolResultForLLM(toolResult: unknown): unknown {
    if (typeof toolResult !== 'object' || !toolResult) return toolResult;
    const result = toolResult as ToolResult;
    // ask_user: the model reads that the card is up, never the form (core/conversation/askForm.mts).
    if (result._action === 'ask_form') return askFormModelCopy(result);
    // show_ui and an MCP result with A2UI: the model reads which surfaces were shown, never the messages (core/conversation/a2uiTool.mts).
    if (result._action === 'a2ui') return (nodeRequire('../../../core/conversation/a2uiTool.mts') as typeof import('../../../core/conversation/a2uiTool.mts')).a2uiModelCopy(result);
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
    if (Object.hasOwn(result, '_sheetEdit')) {
        const { _sheetEdit, ...rest } = result;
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
    if (!streamed) return truncateToolContent(typeof toolResult === 'string' ? toolResult : JSON.stringify(compactToolResultForLLM(toolResult)));
    let resultObj = toolResult;
    if (typeof toolResult === 'string') {
        try { resultObj = JSON.parse(toolResult); } catch { resultObj = { result: toolResult }; }
    }
    return truncateToolContent(JSON.stringify(compactToolResultForLLM(resultObj)));
}
