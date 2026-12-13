// @typecheck strict
/** The same action sites drive server authorisation and the app editor. Never infer them from code or arbitrary props. */
import { canonicalTemplate, inspectTemplate } from '../blockTemplate/index.mjs';
import { slotActionIds } from './clientTriggers.mjs';

/** @typedef {{ actionId: string, via: string, label?: string }} ActionRef */
/** @typedef {Record<string, unknown>} Obj */

export const ACTION_LIST_PROPS = Object.freeze(/** @type {const} */ (['itemActions', 'rowActions', 'bulkActions', 'toolbarActions']));

/** @param {unknown} v @returns {v is Obj} */
function isObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const MEMO_MAX = 100;
/** @type {Map<string, readonly string[]>} */
const raised = new Map();

/** @param {unknown} template @returns {readonly string[]} */
export function templateEvents(template) {
    if (typeof template !== 'string' || !template.includes('data-emit')) return [];
    const known = raised.get(template);
    if (known) return known;
    const events = Object.freeze(inspectTemplate(canonicalTemplate(template).nodes).events);
    if (raised.size >= MEMO_MAX) raised.clear();
    raised.set(template, events);
    return events;
}

/**
 * A template can only raise events actually present on its controls. An isolated code component can raise
 * any declared event. Only the instance's explicit name → action mapping crosses the frame boundary.
 * @param {unknown} holder @param {boolean} template @param {boolean} component @returns {ActionRef[]}
 */
function eventRefs(holder, template, component) {
    if (!isObject(holder) || !isObject(holder.events)) return [];
    const events = holder.events;
    const names = template ? templateEvents(holder.template) : Object.keys(events);
    const out = [];
    for (const name of names) {
        const actionId = Object.hasOwn(events, name) ? events[name] : null;
        if (typeof actionId !== 'string' || !actionId) continue;
        out.push(component ? { actionId, via: `events.${name}` } : { actionId, via: `block.events.${name}`, label: name });
    }
    return out;
}

/** @param {unknown} block */
export function blockActionRefs(block) {
    return eventRefs(block, true, false);
}

/** @param {unknown} node @returns {ActionRef[]} */
export function componentActionRefs(node) {
    if (!isObject(node) || !isObject(node.props)) return [];
    if (node.type === 'code_component') return eventRefs(node.props, false, true);
    if (node.type === 'custom_block') return blockActionRefs(node.props.block);
    if (node.type === 'react_block') return eventRefs(node.props.block, false, false);
    return [];
}

/** @param {unknown} list @param {string} key @param {ActionRef[]} out */
function appendList(list, key, out) {
    if (!Array.isArray(list)) return;
    list.forEach((entry, i) => {
        if (!isObject(entry) || typeof entry.actionId !== 'string' || !entry.actionId) return;
        const label = typeof entry.label === 'string' && entry.label;
        out.push({ actionId: entry.actionId, via: `${key}[${i}]`, ...(label ? { label } : {}) });
    });
}

/** All action references on a single node, in document order. Does not descend into children.
 * @param {unknown} node @param {readonly string[]} eventNames @returns {ActionRef[]}
 */
export function nodeRefs(node, eventNames) {
    if (!isObject(node)) return [];
    /** @type {ActionRef[]} */
    const out = [];
    for (const ev of eventNames) {
        for (const id of slotActionIds(node[ev])) out.push({ actionId: id, via: ev });
    }
    const props = isObject(node.props) ? node.props : {};
    for (const key of ACTION_LIST_PROPS) appendList(props[key], key, out);
    if (typeof props.addRowActionId === 'string' && props.addRowActionId) out.push({ actionId: props.addRowActionId, via: 'addRowActionId' });
    appendList(props.columns, 'columns', out);
    out.push(...componentActionRefs(node));
    return out;
}
