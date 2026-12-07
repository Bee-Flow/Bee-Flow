// @typecheck strict
/**
 * A2UI: a v0.9 (or v0.9.1) envelope rewritten as v1.0, for MCP servers that still send the older version.
 *
 *   version "v0.9"            "1.0"
 *   {"path": p}               {"@path": p}        only where a dynamic value stands, never in a template's path
 *   {"call", "args", "returnType"}   {"@call", "args"}
 *   accessibility / checks    @accessibility / @checks
 *   createSurface.theme       dropped; the v0.9 basic catalogue id becomes the v1.0 one
 *   Text variant h1..h5       Markdown heading markers in the text
 *   TextField validationRegexp   a regex entry in @checks
 *   List listStyle            dropped
 *   updateDataModel without value   value null (v0.9 deleted the key that way)
 *   literal keys starting with @    doubled (@@), as v1.0 reserves the single @
 */

import { BASIC_COMPONENTS } from './catalog.mjs';
import { BASIC_CATALOG_ID } from './limits.mjs';
import { cloneJson, hasOwn, isPlainObject } from './util.mjs';

/** @typedef {import('./index.mjs').A2uiMessage} A2uiMessage */

const V09_VERSIONS = new Set(['v0.9', 'v0.9.1', '0.9', '0.9.1']);
const DYNAMIC_KINDS = new Set(['string', 'number', 'boolean', 'stringList', 'value', 'mediaUrl', 'dateTime']);
const HEADINGS = /** @type {Record<string, number>} */ ({ h1: 1, h2: 2, h3: 3, h4: 4, h5: 5 });

/**
 * Whether a raw envelope says it is v0.9 or v0.9.1.
 * @param {unknown} raw
 */
export function isV09Envelope(raw) {
    return isPlainObject(raw) && typeof raw.version === 'string' && V09_VERSIONS.has(raw.version);
}

/**
 * A v0.9 envelope as v1.0 (a v1.0 envelope comes back as a copy). Null when it is neither, or a v0.9 message that
 * has no v1.0 form (callFunction).
 * @param {unknown} raw
 * @returns {A2uiMessage | null}
 */
export function upgradeV09Message(raw) {
    if (!isPlainObject(raw)) return null;
    if (raw.version === '1.0') return /** @type {A2uiMessage | null} */ (cloneJson(raw) ?? null);
    if (!isV09Envelope(raw)) return null;
    const keys = Object.keys(raw).filter((k) => k !== 'version');
    if (keys.length !== 1 || !isPlainObject(raw[keys[0]])) return null;
    const key = keys[0];
    const body = /** @type {Record<string, unknown>} */ (raw[key]);
    /** @type {Record<string, unknown> | null} */
    let out = null;
    if (key === 'createSurface') out = upgradeCreate(body);
    else if (key === 'updateComponents') out = { ...body, components: upgradeComponents(body.components) };
    else if (key === 'updateDataModel') out = hasOwn(body, 'value') ? { ...body } : { ...body, value: null };
    else if (key === 'deleteSurface') out = { ...body };
    if (!out) return null;
    return /** @type {A2uiMessage | null} */ (cloneJson({ version: '1.0', [key]: out }) ?? null);
}

/**
 * @param {Record<string, unknown>} body
 * @returns {Record<string, unknown>}
 */
function upgradeCreate(body) {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(body)) {
        if (k !== 'theme') out[k] = v;
    }
    if (typeof out.catalogId === 'string' && /v0_9/.test(out.catalogId) && /basic/i.test(out.catalogId)) out.catalogId = BASIC_CATALOG_ID;
    if (hasOwn(out, 'components')) out.components = upgradeComponents(out.components);
    return out;
}

/** @param {unknown} list */
function upgradeComponents(list) {
    return Array.isArray(list) ? list.map(upgradeComponent) : list;
}

/**
 * @param {unknown} comp
 * @returns {unknown}
 */
function upgradeComponent(comp) {
    if (!isPlainObject(comp) || typeof comp.component !== 'string' || !hasOwn(BASIC_COMPONENTS, comp.component)) return comp;
    const spec = BASIC_COMPONENTS[comp.component];
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(comp)) {
        if (k === 'accessibility') out['@accessibility'] = upgradeDynamic(v);
        else if (k === 'checks') out['@checks'] = Array.isArray(v) ? v.map(upgradeRule) : v;
        else if (k === 'validationRegexp' || (k === 'listStyle' && comp.component === 'List')) continue;
        else if (hasOwn(spec.props, k)) out[k] = upgradeProp(spec.props[k].kind, v);
        else out[k] = v;
    }
    if (comp.component === 'Text') upgradeHeading(out);
    if (typeof comp.validationRegexp === 'string') addRegexCheck(out, comp.validationRegexp);
    return out;
}

/**
 * TextField validationRegexp becomes a regex entry in @checks.
 * @param {Record<string, unknown>} out
 * @param {string} pattern
 */
function addRegexCheck(out, pattern) {
    const rule = { condition: { '@call': 'regex', args: { value: out.value ?? '', pattern } } };
    out['@checks'] = [...(Array.isArray(out['@checks']) ? out['@checks'] : []), rule];
}

/**
 * Text variant h1..h5 becomes Markdown heading markers.
 * @param {Record<string, unknown>} out
 */
function upgradeHeading(out) {
    const level = typeof out.variant === 'string' && hasOwn(HEADINGS, out.variant) ? HEADINGS[out.variant] : 0;
    if (!level) return;
    delete out.variant;
    const marks = '#'.repeat(level);
    if (typeof out.text === 'string') out.text = `${marks} ${out.text}`;
    else if (isPlainObject(out.text) && typeof out.text['@path'] === 'string') out.text = { '@call': 'formatString', args: { value: `${marks} \${${out.text['@path']}}` } };
}

/** @param {unknown} rule */
function upgradeRule(rule) {
    return isPlainObject(rule) ? { ...rule, condition: upgradeDynamic(rule.condition) } : rule;
}

/**
 * @param {string} kind
 * @param {unknown} value
 * @returns {unknown}
 */
function upgradeProp(kind, value) {
    if (DYNAMIC_KINDS.has(kind)) return upgradeDynamic(value);
    if (kind === 'action') return upgradeAction(value);
    if ((kind === 'tabs' || kind === 'options') && Array.isArray(value)) {
        const field = kind === 'tabs' ? 'title' : 'label';
        return value.map((item) => (isPlainObject(item) && hasOwn(item, field) ? { ...item, [field]: upgradeDynamic(item[field]) } : item));
    }
    if (kind === 'icon' && isPlainObject(value)) return hasOwn(value, 'svgPath') ? { ...value, svgPath: upgradeDynamic(value.svgPath) } : upgradeDynamic(value);
    return value;
}

/** @param {unknown} action */
function upgradeAction(action) {
    if (!isPlainObject(action)) return action;
    if (isPlainObject(action.event)) {
        const event = { ...action.event };
        if (hasOwn(event, 'context')) event.context = upgradeDynamic(event.context);
        return { ...action, event };
    }
    if (hasOwn(action, 'functionCall')) return { ...action, functionCall: upgradeDynamic(action.functionCall) };
    return action;
}

/**
 * A v0.9 dynamic value in v1.0 form.
 * @param {unknown} value
 * @returns {unknown}
 */
export function upgradeDynamic(value) {
    if (Array.isArray(value)) return value.map(upgradeDynamic);
    if (!isPlainObject(value)) return value;
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === 'path' && typeof value.path === 'string') return { '@path': value.path };
    if (typeof value.call === 'string' && keys.every((k) => k === 'call' || k === 'args' || k === 'returnType')) {
        /** @type {Record<string, unknown>} */
        const args = {};
        if (isPlainObject(value.args)) for (const [k, v] of Object.entries(value.args)) args[k] = upgradeDynamic(v);
        return { '@call': value.call, args };
    }
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k.startsWith('@') ? `@${k}` : k] = upgradeDynamic(v);
    return out;
}
