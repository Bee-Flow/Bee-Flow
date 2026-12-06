// @typecheck strict
/**
 * A2UI: the action a person's message carries (a Button press, renderer_to_agent `action`), cut to its allowed
 * shape on the server, and the text the AI reads for it.
 *
 * The browser resolves the action (resolveActionEvent) and sends it with the message; the server never trusts that
 * shape: sanitizeA2uiAction keeps the known fields only, checks the ids, caps the strings, keeps context and
 * dataModel as plain JSON and refuses the whole action when it is over A2UI_LIMITS.actionBytes.
 */

import { A2UI_LIMITS, A2UI_VERSION } from './limits.mjs';
import { isA2uiIdentifier, isPlainObject, isSurfaceId, isUnsafeKey, jsonBytes } from './util.mjs';

/** @typedef {import('./index.mjs').A2uiAction} A2uiAction */

const MAX_ARRAY_ITEMS = 1000;
const MAX_KEY_LENGTH = 256;
/** The value types an object key keeps (functions, symbols, bigints and undefined are dropped). */
const JSON_TYPES = new Set(['string', 'number', 'boolean', 'object']);

/**
 * A plain JSON copy: strings capped, numbers finite, nesting and arrays bounded, unsafe keys dropped.
 * @param {unknown} value
 * @param {number} depth
 * @returns {unknown}
 */
function plainJson(value, depth) {
    if (typeof value === 'string') return value.length > A2UI_LIMITS.stringLength ? value.slice(0, A2UI_LIMITS.stringLength) : value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'boolean' || value === null) return value;
    if (depth >= A2UI_LIMITS.jsonDepth) return null;
    if (Array.isArray(value)) return value.slice(0, MAX_ARRAY_ITEMS).map((v) => plainJson(v, depth + 1));
    if (!isPlainObject(value)) return null;
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        if (isUnsafeKey(k) || k.length > MAX_KEY_LENGTH || !JSON_TYPES.has(typeof v)) continue;
        out[k] = plainJson(v, depth + 1);
    }
    return out;
}

/**
 * The client's ISO 8601 timestamp when it is one, else now.
 * @param {unknown} value
 * @returns {string}
 */
function timestampOf(value) {
    return typeof value === 'string' && value.length <= 64 && !Number.isNaN(Date.parse(value)) ? value : new Date().toISOString();
}

/**
 * The action in its allowed shape, or null when it is not one (a missing or invalid name or id, or too large).
 * Takes the action itself or the renderer_to_agent envelope `{"version":"1.0","action":{...}}` (its `dataModel`
 * may sit next to `action`).
 * @param {unknown} raw
 * @returns {A2uiAction | null}
 */
export function sanitizeA2uiAction(raw) {
    if (!isPlainObject(raw)) return null;
    const src = isPlainObject(raw.action) && raw.name === undefined ? { dataModel: raw.dataModel, ...raw.action } : raw;
    const name = typeof src.name === 'string' ? src.name.trim() : '';
    if (!name || name.length > A2UI_LIMITS.idLength) return null;
    if (!isSurfaceId(src.surfaceId) || !isA2uiIdentifier(src.sourceComponentId)) return null;
    /** @type {A2uiAction} */
    const action = { name, surfaceId: src.surfaceId, sourceComponentId: src.sourceComponentId, timestamp: timestampOf(src.timestamp), context: {} };
    if (typeof src.userMessage === 'string' && src.userMessage.trim()) action.userMessage = src.userMessage.trim().slice(0, A2UI_LIMITS.stringLength);
    if (isPlainObject(src.context)) action.context = /** @type {Record<string, unknown>} */ (plainJson(src.context, 0));
    if (isPlainObject(src.dataModel)) action.dataModel = /** @type {Record<string, unknown>} */ (plainJson(src.dataModel, 0));
    return jsonBytes(action) > A2UI_LIMITS.actionBytes ? null : action;
}

/**
 * What the AI reads for an action: one plain line, the renderer_to_agent envelope as JSON, and when the surface
 * sends its data model, the transport metadata `{"a2uiRendererDataModel": {"version": "1.0", "surfaces": {...}}}`.
 * @param {A2uiAction} action
 * @returns {string}
 */
export function a2uiActionModelText(action) {
    const said = action.userMessage ? `"${action.userMessage.replace(/\s+/g, ' ').slice(0, 300)}"` : `the action "${action.name}"`;
    /** @type {Record<string, unknown>} */
    const body = { name: action.name, surfaceId: action.surfaceId, sourceComponentId: action.sourceComponentId, timestamp: action.timestamp };
    if (action.userMessage) body.userMessage = action.userMessage;
    body.context = action.context;
    const lines = [
        `The person used the interface you showed (surface "${action.surfaceId}", component "${action.sourceComponentId}"): ${said}.`,
        JSON.stringify({ version: A2UI_VERSION, action: body }),
    ];
    if (action.dataModel) {
        const surfaces = {};
        Object.defineProperty(surfaces, action.surfaceId, { value: action.dataModel, enumerable: true });
        lines.push(JSON.stringify({ a2uiRendererDataModel: { version: A2UI_VERSION, surfaces } }));
    }
    return lines.join('\n');
}
