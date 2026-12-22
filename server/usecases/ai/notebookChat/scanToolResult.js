// @typecheck strict
const log = require('../../../telemetry/log');
const { isShieldUnavailable } = require('../../../core/privacy/shieldAvailability');
const { isAgentSearchTool } = require('../../../integrations/agentSearchTools');
const { isReadUrlTool } = require('../../../integrations/readUrlTools');
// read_url ships with AGENT_SEARCH_TOOLS and is handled as a web tool here.
const isWebTool = (/** @type {string} */ name) => isAgentSearchTool(name) || isReadUrlTool(name);
const { inputFailureMode } = require('../../../core/privacy/piiDetection/inputPolicy.mts');

const WITHHELD_RESULT = '[Tool result withheld by Privacy Shield]';

/** @typedef {Awaited<ReturnType<typeof import('../../../core/privacy/orgShield').resolveShieldFor>>} Shield */
/**
 * Scan retrieved source and web text. Document tools already use token
 * space, and legal tools need public identifiers intact for citations.
 * @param {string} text
 * @param {{ toolName: string, notebookId: string, shieldNow: () => Promise<Shield> }} ctx
 */
async function scanNotebookToolResult(text, { toolName, notebookId, shieldNow }) {
    const isKb = toolName === 'notebook_kb_search';
    if (!text || (!isKb && !isWebTool(toolName))) return text;
    const shield = await shieldNow();
    if (!shield?.enabled || (isKb && shield.privacy_scan_knowledge_bases === false)) return text;

    try {
        const { scanAttachmentText } = require('../../../core/dlp/attachmentScanner');
        const result = await scanAttachmentText({ text, filename: toolName + '-result', orgShield: shield, conversationId: notebookId });
        if (result.action === 'block' || result.action === 'ask') return WITHHELD_RESULT;
        if (typeof result.text === 'string') return result.text;
    } catch (error) {
        if (isShieldUnavailable(error)) throw error;
        log.warn('[NotebookChat] Tool result scan failed:', error instanceof Error ? error.message : 'unavailable');
    }
    return inputFailureMode(shield) === 'fail_open' ? text : WITHHELD_RESULT;
}

module.exports = { scanNotebookToolResult, isWebTool };
