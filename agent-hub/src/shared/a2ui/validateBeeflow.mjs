// @typecheck strict
/**
 * A2UI validation of the Bee Flow catalogue's own property kinds (catalogBeeflow.mjs): KeyValue and Timeline items,
 * Table columns and rows, Chart labels and series, Progress's fraction, an Image's focus, and the HtmlFrame / McpApp properties, plus
 * the rule that those two only pass a run with allowHtml and stay within A2UI_LIMITS.htmlBytes / mcpAppBytes.
 *
 * A list property takes a literal list or a {"@path": ...} binding to one; a literal list is held to its limit
 * here, a bound one by the renderer (it draws at most the same number).
 */

import { HTML_COMPONENT_NAMES } from './catalogBeeflow.mjs';
import { IMAGE_FOCUS_WORDS, parseImageFocus } from './imageFrame.mjs';
import { A2UI_LIMITS } from './limits.mjs';
import { hasOwn, isPlainObject, jsonBytes, utf8Bytes } from './util.mjs';
import { checkDirective, checkDynamic, checkLiteral, child, onlyKeys, typeName } from './validateValues.mjs';
import { checkIcon } from './validateProps.mjs';

/** @typedef {import('./catalog.mjs').A2uiPropSpec} A2uiPropSpec */
/** @typedef {import('./catalog.mjs').A2uiPropKind} A2uiPropKind */
/** @typedef {import('./validateValues.mjs').ValueChecker} ValueChecker */
/** @typedef {(spec: A2uiPropSpec, value: unknown, path: string, c: ValueChecker) => void} PropCheck */

const ALIGNS = ['start', 'end'];
const FORMATS = ['text', 'number', 'currency', 'date', 'percent'];

/**
 * A {"@path"} binding: checked and true; anything else: false (nothing reported).
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 */
function boundList(value, path, c) {
    if (!isPlainObject(value) || !hasOwn(value, '@path')) return false;
    checkDirective(value, path, c, { expected: null, allowOpenUrl: false, depth: 1 });
    return true;
}

/**
 * A literal list of at most `max` items, each checked by `each`; or a binding.
 * @param {unknown} value
 * @param {string} path
 * @param {ValueChecker} c
 * @param {{ max: number, min?: number, what: string, binding?: boolean }} opts
 * @param {(item: unknown, path: string) => void} each
 */
function checkList(value, path, c, opts, each) {
    if (opts.binding !== false && boundList(value, path, c)) return;
    const min = opts.min ?? 0;
    if (!Array.isArray(value) || value.length < min || value.length > opts.max) {
        const bound = opts.binding === false ? '' : ' or a {"@path": "/..."} binding to one';
        c.fail(path, `Expected ${opts.what}: a list of ${min} to ${opts.max} items${bound}, got ${typeName(value)}.`);
        return;
    }
    value.forEach((item, i) => each(item, child(path, i)));
}

/**
 * An object item of a list: its allowed keys, its required ones, and a check per key.
 * @param {unknown} item
 * @param {string} path
 * @param {ValueChecker} c
 * @param {string} what
 * @param {Record<string, { required?: boolean, check: (v: unknown, p: string) => void }>} keys
 */
function checkItem(item, path, c, what, keys) {
    if (!isPlainObject(item)) {
        c.fail(path, `${what} is an object with ${Object.keys(keys).join(', ')}.`);
        return;
    }
    onlyKeys(item, Object.keys(keys), path, c, what);
    for (const [key, rule] of Object.entries(keys)) {
        if (hasOwn(item, key)) rule.check(item[key], child(path, key));
        else if (rule.required) c.fail(path, `${what} needs "${key}".`);
    }
}

/** @param {ValueChecker} c */
const dynString = (c) => ({ required: true, check: (/** @type {unknown} */ v, /** @type {string} */ p) => checkDynamic(v, 'string', p, c, 1) });
/** @param {ValueChecker} c */
const optString = (c) => ({ check: (/** @type {unknown} */ v, /** @type {string} */ p) => checkDynamic(v, 'string', p, c, 1) });

/**
 * @param {unknown} v
 * @param {readonly string[]} values
 * @param {string} p
 * @param {ValueChecker} c
 */
function checkEnum(v, values, p, c) {
    if (!values.includes(/** @type {string} */ (v))) c.fail(p, `Expected one of ${values.join(', ')}, got ${typeName(v)}.`);
}

/** @type {Partial<Record<A2uiPropKind, PropCheck>>} */
export const BEEFLOW_PROP_CHECKS = {
    fraction: (s, v, p, c) => {
        checkDynamic(v, 'number', p, c, 1);
        if (typeof v === 'number' && (v < 0 || v > 1)) c.fail(p, `Expected a number from 0 to 1 (0.4 is 40%), got ${v}.`);
    },
    keyValueItems: (s, v, p, c) => checkList(v, p, c, { max: A2UI_LIMITS.items, what: '[{label, value}]' },
        (item, ip) => checkItem(item, ip, c, 'An item', { label: dynString(c), value: dynString(c) })),
    timelineItems: (s, v, p, c) => checkList(v, p, c, { max: A2UI_LIMITS.items, what: '[{time, title, text?, icon?}]' },
        (item, ip) => checkItem(item, ip, c, 'A timeline item', {
            time: dynString(c), title: dynString(c), text: optString(c), icon: { check: (iv, ipp) => checkIcon(iv, ipp, c) },
        })),
    tableColumns: (s, v, p, c) => {
        const keys = new Set();
        checkList(v, p, c, { min: 1, max: A2UI_LIMITS.tableColumns, what: '[{key, label, align?, format?}]', binding: false }, (item, ip) => {
            checkItem(item, ip, c, 'A column', {
                key: { required: true, check: (kv, kp) => {
                    if (typeof kv !== 'string' || !kv || kv.length > A2UI_LIMITS.idLength) c.fail(kp, 'A column key is the name of a field in each row, such as "amount".');
                    else if (keys.has(kv)) c.fail(kp, `The column key "${kv}" appears twice.`);
                    else keys.add(kv);
                } },
                label: dynString(c),
                align: { check: (av, ap) => checkEnum(av, ALIGNS, ap, c) },
                format: { check: (fv, fp) => checkEnum(fv, FORMATS, fp, c) },
            });
        });
    },
    tableRows: (s, v, p, c) => checkList(v, p, c, { max: A2UI_LIMITS.tableRows, what: '[{<column key>: value}]' }, (row, rp) => {
        if (isPlainObject(row)) checkLiteral(row, rp, c, 1);
        else c.fail(rp, `A row is an object with a value per column key, got ${typeName(row)}.`);
    }),
    chartLabels: (s, v, p, c) => checkList(v, p, c, { min: 1, max: A2UI_LIMITS.chartPoints, what: 'labels (strings)' }, (label, lp) => {
        if (typeof label !== 'string') c.fail(lp, `A chart label is a string, got ${typeName(label)}.`);
    }),
    chartSeries: (s, v, p, c) => checkList(v, p, c, { min: 1, max: A2UI_LIMITS.chartSeries, what: '[{name, values}]', binding: false },
        (item, ip) => checkItem(item, ip, c, 'A series', {
            name: dynString(c),
            values: { required: true, check: (vv, vp) => checkList(vv, vp, c, { min: 1, max: A2UI_LIMITS.chartPoints, what: 'values (numbers)' }, (n, np) => {
                if (typeof n !== 'number' || !Number.isFinite(n)) c.fail(np, `A chart value is a number, got ${typeName(n)}.`);
            }) },
        })),
    imageFocus: (s, v, p, c) => {
        checkDynamic(v, 'string', p, c, 1);
        if (typeof v === 'string' && !parseImageFocus(v)) {
            c.fail(p, `An Image focus is one of ${IMAGE_FOCUS_WORDS.join(', ')}, or x and y in percent such as "30% 20%".`);
        }
    },
    html: (s, v, p, c) => {
        if (typeof v !== 'string' || !v.trim()) c.fail(p, 'html is the HTML document as a string.');
    },
    literalString: (s, v, p, c) => {
        if (typeof v !== 'string' || !v) c.fail(p, `Expected a non-empty string, got ${typeName(v)}.`);
    },
    jsonObject: (s, v, p, c) => {
        if (!isPlainObject(v)) c.fail(p, `Expected a JSON object, got ${typeName(v)}.`);
    },
};

/**
 * HtmlFrame and McpApp: only in a run with allowHtml, and within their byte limits. False when the component is
 * refused outright (its properties are then not checked).
 * @param {string} type
 * @param {Record<string, unknown>} comp
 * @param {string} path
 * @param {ValueChecker} c
 * @returns {boolean}
 */
export function checkHtmlComponent(type, comp, path, c) {
    if (!HTML_COMPONENT_NAMES.includes(type)) return true;
    if (!c.allowHtml) {
        c.fail(child(path, 'component'), `${type} is not available here; build the interface from the other components of the catalogue.`, 'UNSUPPORTED');
        return false;
    }
    const html = typeof comp.html === 'string' ? utf8Bytes(comp.html) : 0;
    if (type === 'HtmlFrame' && html > A2UI_LIMITS.htmlBytes) {
        c.fail(child(path, 'html'), `The HTML is ${html} bytes; at most ${A2UI_LIMITS.htmlBytes} are allowed.`);
    }
    if (type === 'McpApp') {
        const total = html + jsonBytes(comp.toolInput ?? null) + jsonBytes(comp.toolResult ?? null);
        if (total > A2UI_LIMITS.mcpAppBytes) c.fail(path, `This MCP App is ${total} bytes with its tool input and result; at most ${A2UI_LIMITS.mcpAppBytes} are allowed.`);
    }
    return true;
}

/**
 * Whether a key of a component holds content exempt from the per-string length limit (the HTML of an HtmlFrame or
 * McpApp, an McpApp's tool input and result); checkHtmlComponent holds those to their own byte limits.
 * @param {Record<string, unknown>} obj
 * @param {string} key
 */
export function isHtmlContentKey(obj, key) {
    return typeof obj.component === 'string' && HTML_COMPONENT_NAMES.includes(obj.component) && hasOwn(obj, 'id')
        && (key === 'html' || key === 'toolInput' || key === 'toolResult');
}
