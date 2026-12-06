// @typecheck strict
/**
 * A2UI over MCP: the messages inside a tool result (CallToolResult).
 *
 *   content[] {type: 'resource', resource: {mimeType: 'application/a2ui+json', text}}   text: a JSON array, one
 *            object or JSONL; every message in it is returned, in order (the v0.9 type application/json+a2ui too)
 *   _meta.ui.resourceUri 'a2ui://...'   the template resource the tool's surface uses, read by the caller with
 *            resources/read; other URIs (such as ui:// of MCP apps) are not ours and give null
 *
 * Everything else in the result is ignored. The messages come back as found: validateA2uiMessages decides what of
 * them may be shown.
 */

import { A2UI_LIMITS, A2UI_MIME_TYPE, A2UI_V09_MIME_TYPE } from './limits.mjs';
import { isPlainObject, parseA2uiText } from './util.mjs';

const MIME_TYPES = new Set([A2UI_MIME_TYPE, A2UI_V09_MIME_TYPE]);
const MAX_URI_LENGTH = 2048;

/**
 * @param {unknown} result  an MCP CallToolResult
 * @returns {{ messages: unknown[], resourceUri: string | null }}
 */
export function a2uiFromMcpResult(result) {
    /** @type {unknown[]} */
    const messages = [];
    if (!isPlainObject(result)) return { messages, resourceUri: null };
    const content = Array.isArray(result.content) ? result.content : [];
    for (const item of content) {
        if (messages.length > A2UI_LIMITS.messagesPerCall) break;
        const text = a2uiText(item);
        const parsed = text === null ? null : parseA2uiText(text);
        if (parsed) messages.push(...parsed.slice(0, A2UI_LIMITS.messagesPerCall + 1 - messages.length));
    }
    return { messages, resourceUri: resourceUriOf(result) };
}

/**
 * The text of an embedded A2UI resource, or null.
 * @param {unknown} item
 * @returns {string | null}
 */
function a2uiText(item) {
    if (!isPlainObject(item) || item.type !== 'resource' || !isPlainObject(item.resource)) return null;
    const { mimeType, text } = item.resource;
    if (typeof mimeType !== 'string' || !MIME_TYPES.has(mimeType.split(';')[0].trim().toLowerCase())) return null;
    if (typeof text !== 'string' || text.length > A2UI_LIMITS.callBytes) return null;
    return text;
}

/**
 * @param {Record<string, unknown>} result
 * @returns {string | null}
 */
function resourceUriOf(result) {
    const meta = result._meta;
    const ui = isPlainObject(meta) ? meta.ui : undefined;
    if (!isPlainObject(ui)) return null;
    const uri = ui.resourceUri;
    if (typeof uri !== 'string' || !uri.startsWith('a2ui://') || uri.length > MAX_URI_LENGTH || /\s/.test(uri)) return null;
    if (typeof ui.mimeType === 'string' && !MIME_TYPES.has(ui.mimeType)) return null;
    return uri;
}
