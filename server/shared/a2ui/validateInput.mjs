// @typecheck strict
/**
 * A2UI validation, before any message is read: the call as a list of envelopes (from an array, one envelope, JSON
 * text or JSONL), the surface an envelope names (for errors), and the size limits every value is held to
 * (stringLength, jsonDepth). The HTML of an HtmlFrame or McpApp is exempt from stringLength: validateBeeflow.mjs
 * holds it to htmlBytes / mcpAppBytes.
 */

import { A2UI_LIMITS } from './limits.mjs';
import { cloneJson, isPlainObject, parseA2uiText } from './util.mjs';
import { isHtmlContentKey } from './validateBeeflow.mjs';
import { child } from './validateValues.mjs';

/** @typedef {import('./report.mjs').Report} Report */
/** @typedef {import('./report.mjs').ValueChecker} ValueChecker */

export const MESSAGE_KEYS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'];
export const UNSUPPORTED_KEYS = ['callRendererFunction', 'agentFunctionResponse'];

/**
 * @param {unknown} raw
 * @param {Report} report
 * @param {boolean} allowHtml  a call that may carry HTML may be longer by mcpAppBytes
 * @returns {unknown[] | null}
 */
export function readInput(raw, report, allowHtml) {
    let input = raw;
    if (typeof input === 'string') {
        const max = A2UI_LIMITS.callBytes + (allowHtml ? A2UI_LIMITS.mcpAppBytes : 0);
        if (input.length > max) {
            report.add('VALIDATION_FAILED', '', '', `The call is longer than ${max} characters; send a smaller interface.`);
            return null;
        }
        input = parseA2uiText(input);
        if (!input) {
            report.add('VALIDATION_FAILED', '', '', 'The messages are not valid JSON; send a JSON array of envelopes such as [{"version":"1.0","createSurface":{...}}].');
            return null;
        }
    }
    if (isPlainObject(input) && Array.isArray(input.messages) && Object.keys(input).length === 1) input = input.messages;
    const list = cloneJson(Array.isArray(input) ? input : [input]);
    if (!Array.isArray(list) || list.length === 0) {
        report.add('VALIDATION_FAILED', '', '', 'Send at least one message, as a JSON array of envelopes.');
        return null;
    }
    if (list.length > A2UI_LIMITS.messagesPerCall) {
        report.add('VALIDATION_FAILED', '', '', `A call holds at most ${A2UI_LIMITS.messagesPerCall} messages; this one has ${list.length}. Put the components of a surface in one createSurface or updateComponents.`);
        return null;
    }
    return list;
}

/**
 * The surfaceId an envelope names, for errors ('' when it names none).
 * @param {unknown} envelope
 * @returns {string}
 */
export function surfaceIdOf(envelope) {
    if (!isPlainObject(envelope)) return '';
    for (const key of [...MESSAGE_KEYS, ...UNSUPPORTED_KEYS]) {
        const body = envelope[key];
        if (isPlainObject(body) && typeof body.surfaceId === 'string') return body.surfaceId.slice(0, A2UI_LIMITS.idLength);
    }
    return '';
}

/**
 * Strings over stringLength and nesting over jsonDepth, anywhere in a value.
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 * @param {number} depth
 * @returns {boolean} true when the value is within the limits
 */
export function withinSizeLimits(value, path, c, depth) {
    if (typeof value === 'string') {
        if (value.length <= A2UI_LIMITS.stringLength) return true;
        c.fail(path, `This string has ${value.length} characters; at most ${A2UI_LIMITS.stringLength} are allowed.`);
        return false;
    }
    if (value === null || typeof value !== 'object') return true;
    if (depth > A2UI_LIMITS.jsonDepth + 8) {
        c.fail(path, `This value is nested more than ${A2UI_LIMITS.jsonDepth} levels deep.`);
        return false;
    }
    let ok = true;
    const entries = Array.isArray(value) ? value.map((v, i) => /** @type {[string, unknown]} */ ([String(i), v])) : Object.entries(value);
    for (const [k, v] of entries) {
        if (k.length > A2UI_LIMITS.stringLength) {
            c.fail(path, 'An object key is too long.');
            return false;
        }
        if (!Array.isArray(value) && isHtmlContentKey(/** @type {Record<string, unknown>} */ (value), k)) continue;
        if (!withinSizeLimits(v, child(path, k), c, depth + 1)) ok = false;
        if (c.report.full) return false;
    }
    return ok;
}
