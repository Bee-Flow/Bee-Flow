// @typecheck strict
/**
 * A2UI: the value of a property, a check and a Button's action, in one surface's data model.
 *
 *   literal                       itself (a plain string is never interpolated; that is formatString's job)
 *   {"@path": "/a/b"} or "b"      the data model at that path (relative to ctx.scope inside a template item)
 *   {"@call": "fn", "args": {}}   the function's result; arguments are resolved first, DynamicBoolean ones coerced
 *   literal object / array        every nested binding or call resolved, `@@key` written as `@key`
 *
 * A surface is data from the AI or an MCP server, so nothing here throws on it: a missing path, an unknown
 * function, a bad argument or a call that is not allowed (openUrl outside a user gesture, @index outside a
 * template) gives undefined and the rest of the surface keeps drawing. A value nested deeper than 64 levels gives
 * undefined as a whole.
 */

import { BASIC_CATALOG_ID } from './limits.mjs';
import { BASIC_FUNCTIONS } from './catalog.mjs';
import { parseTemplate } from './expression.mjs';
import { runBasicFunction, toNumber } from './functions.mjs';
import { getPointer, resolvePath } from './pointer.mjs';
import { hasOwn, isPlainObject, isUnsafeKey, own } from './util.mjs';

/** @typedef {import('./index.mjs').A2uiEvalContext} A2uiEvalContext */
/** @typedef {import('./index.mjs').A2uiValidationResult} A2uiValidationResult */
/** @typedef {import('./catalog.mjs').A2uiPropKind} A2uiPropKind */

const MAX_DEPTH = 64;
const RESERVED_KEY = /^@([^@]|$)/;
const OPEN_URL_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

/**
 * The value of a dynamic property.
 * @param {unknown} value
 * @param {A2uiEvalContext} ctx
 * @returns {unknown}
 */
export function evaluateDynamic(value, ctx) {
    try {
        return evalValue(value, ctx, 0);
    } catch {
        return undefined;
    }
}

/**
 * @param {unknown} value
 * @param {A2uiEvalContext} ctx
 * @param {number} depth
 * @returns {unknown}
 */
function evalValue(value, ctx, depth) {
    if (depth > MAX_DEPTH) throw new RangeError('A2UI value nested too deeply');
    if (Array.isArray(value)) return value.map((v) => evalValue(v, ctx, depth + 1));
    if (!isPlainObject(value)) return value;
    if (hasOwn(value, '@path')) {
        const path = value['@path'];
        return typeof path === 'string' ? getPointer(ctx.dataModel, resolvePath(path, ctx.scope || '')) : undefined;
    }
    if (hasOwn(value, '@call')) return callFunction(value, ctx, depth);
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        if (RESERVED_KEY.test(k)) continue;
        const key = k.startsWith('@@') ? k.slice(1) : k;
        if (isUnsafeKey(key)) continue;
        Object.defineProperty(out, key, { value: evalValue(v, ctx, depth + 1), enumerable: true, writable: true, configurable: true });
    }
    return out;
}

/**
 * @param {Record<string, unknown>} call
 * @param {A2uiEvalContext} ctx
 * @param {number} depth
 * @returns {unknown}
 */
function callFunction(call, ctx, depth) {
    const name = call['@call'];
    if (typeof name !== 'string') return undefined;
    if (call.catalogId !== undefined && call.catalogId !== BASIC_CATALOG_ID) return undefined;
    const args = isPlainObject(call.args) ? call.args : {};
    if (name === '@index') {
        if (typeof ctx.index !== 'number') return undefined;
        const offset = hasOwn(args, 'offset') ? toNumber(evalValue(args.offset, ctx, depth + 1)) : 0;
        return ctx.index + (Number.isFinite(offset) ? offset : 0);
    }
    const spec = hasOwn(BASIC_FUNCTIONS, name) ? BASIC_FUNCTIONS[name] : undefined;
    if (!spec || spec.system) return undefined;
    if (name === 'formatString') return formatString(evalValue(own(args, 'value'), ctx, depth + 1), ctx, depth + 1);
    if (name === 'openUrl') return openUrl(evalValue(own(args, 'url'), ctx, depth + 1), ctx);
    return runBasicFunction(name, resolveArgs(spec, args, ctx, depth), ctx.locale);
}

/**
 * A function's arguments, resolved; DynamicBoolean ones coerced.
 * @param {import('./catalog.mjs').A2uiFunctionSpec} spec
 * @param {Record<string, unknown>} args
 * @param {A2uiEvalContext} ctx
 * @param {number} depth
 * @returns {Record<string, unknown>}
 */
function resolveArgs(spec, args, ctx, depth) {
    /** @type {Record<string, unknown>} */
    const resolved = {};
    for (const [argName, argSpec] of Object.entries(spec.args)) {
        if (!hasOwn(args, argName)) continue;
        if (argSpec.kind === 'booleanList') {
            const list = args[argName];
            resolved[argName] = Array.isArray(list) ? list.map((v) => coerceBoolean(evalValue(v, ctx, depth + 1))) : [];
        } else {
            const v = evalValue(args[argName], ctx, depth + 1);
            resolved[argName] = argSpec.kind === 'boolean' ? coerceBoolean(v) : v;
        }
    }
    return resolved;
}

/** @type {Map<string, ReturnType<typeof parseTemplate>>} */
const templates = new Map();

/**
 * @param {unknown} template
 * @param {A2uiEvalContext} ctx
 * @param {number} depth
 * @returns {string}
 */
function formatString(template, ctx, depth) {
    if (typeof template !== 'string') return toA2uiText(template);
    let parsed = templates.get(template);
    if (!parsed) {
        parsed = parseTemplate(template);
        if (templates.size >= 512) templates.clear();
        templates.set(template, parsed);
    }
    if (parsed.error) return '';
    const passive = { ...ctx, userActivated: false };
    return parsed.parts.map((part) => toA2uiText(typeof part === 'string' ? part : evalValue(part, passive, depth + 1))).join('');
}

/**
 * Opens an http, https or mailto URL through ctx.openUrl, only during a user gesture.
 * @param {unknown} url
 * @param {A2uiEvalContext} ctx
 * @returns {undefined}
 */
function openUrl(url, ctx) {
    if (!ctx.userActivated || typeof url !== 'string' || typeof ctx.openUrl !== 'function') return undefined;
    let parsed;
    try {
        parsed = new URL(url.trim());
    } catch {
        return undefined;
    }
    if (OPEN_URL_SCHEMES.has(parsed.protocol)) ctx.openUrl(parsed.href);
    return undefined;
}

/**
 * A value as text: null and undefined are '', numbers and booleans their usual form, objects and arrays JSON.
 * @param {unknown} value
 * @returns {string}
 */
export function toA2uiText(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value) ?? '';
        } catch {
            return '';
        }
    }
    return String(value);
}

/**
 * Whether a value is a ValidationResult (an object with a boolean `valid`).
 * @param {unknown} value
 * @returns {value is A2uiValidationResult}
 */
export function isValidationResult(value) {
    return isPlainObject(value) && typeof value.valid === 'boolean';
}

/**
 * The protocol's DynamicBoolean coercion: booleans stay, a ValidationResult gives `valid`, "true"/"false" in any
 * case give their boolean, 0 is false and other numbers true; every other value (other strings, null, objects,
 * arrays) is false.
 * @param {unknown} value
 * @returns {boolean}
 */
export function coerceBoolean(value) {
    if (typeof value === 'boolean') return value;
    if (isValidationResult(value)) return value.valid;
    if (typeof value === 'string') return value.toLowerCase() === 'true';
    if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
    return false;
}

/**
 * A property's value read the way its kind wants it: `boolean` coerced, `string` (and mediaUrl, dateTime) as text,
 * `number` as a finite number or undefined, `stringList` as an array of strings; anything else as it resolves.
 * @param {unknown} value
 * @param {A2uiPropKind | string} kind
 * @param {A2uiEvalContext} ctx
 * @returns {unknown}
 */
export function evaluateAs(value, kind, ctx) {
    const v = evaluateDynamic(value, ctx);
    switch (kind) {
        case 'boolean': return coerceBoolean(v);
        case 'string': case 'mediaUrl': case 'dateTime': return toA2uiText(v);
        case 'number': {
            const n = toNumber(v);
            return Number.isFinite(n) ? n : undefined;
        }
        case 'stringList': return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : typeof v === 'string' && v ? [v] : [];
        default: return v;
    }
}

/**
 * The failing checks of a component (empty when every check passes). A failing boolean gets the rule's message
 * and severity 'error'; a failing ValidationResult keeps its own message (else the rule's) and severity (else
 * 'error'). A check whose condition cannot be evaluated fails.
 * @param {unknown} checks  the component's `@checks`
 * @param {A2uiEvalContext} ctx
 * @returns {A2uiValidationResult[]}
 */
export function evaluateChecks(checks, ctx) {
    if (!Array.isArray(checks)) return [];
    const passive = { ...ctx, userActivated: false };
    /** @type {A2uiValidationResult[]} */
    const failing = [];
    for (const rule of checks) {
        if (!isPlainObject(rule)) continue;
        const outcome = evaluateDynamic(rule.condition, passive);
        const ruleMessage = typeof rule.message === 'string' ? rule.message : undefined;
        if (isValidationResult(outcome)) {
            if (outcome.valid) continue;
            const severity = outcome.severity === 'warning' || outcome.severity === 'info' ? outcome.severity : 'error';
            /** @type {A2uiValidationResult} */
            const r = { valid: false, severity };
            if (typeof outcome.code === 'string') r.code = outcome.code;
            const message = typeof outcome.message === 'string' ? outcome.message : ruleMessage;
            if (message !== undefined) r.message = message;
            failing.push(r);
        } else if (!coerceBoolean(outcome)) {
            failing.push(ruleMessage === undefined ? { valid: false, severity: 'error' } : { valid: false, message: ruleMessage, severity: 'error' });
        }
    }
    return failing;
}

/**
 * A Button's `action.event` with its userMessage and context resolved (null for a functionCall action or a
 * malformed one). Context keys `@@x` become `@x`; a value that resolves to undefined is sent as null.
 * @param {unknown} action
 * @param {A2uiEvalContext} ctx
 * @returns {{ name: string, userMessage?: string, context: Record<string, unknown> } | null}
 */
export function resolveActionEvent(action, ctx) {
    const event = own(action, 'event');
    if (!isPlainObject(event) || typeof event.name !== 'string' || !event.name) return null;
    const passive = { ...ctx, userActivated: false };
    /** @type {Record<string, unknown>} */
    const context = {};
    if (isPlainObject(event.context)) {
        for (const [k, v] of Object.entries(event.context)) {
            if (RESERVED_KEY.test(k)) continue;
            const key = k.startsWith('@@') ? k.slice(1) : k;
            if (isUnsafeKey(key)) continue;
            const value = evaluateDynamic(v, passive);
            Object.defineProperty(context, key, { value: value === undefined ? null : value, enumerable: true, writable: true, configurable: true });
        }
    }
    /** @type {{ name: string, userMessage?: string, context: Record<string, unknown> }} */
    const out = { name: event.name, context };
    if (hasOwn(event, 'userMessage')) {
        const text = toA2uiText(evaluateDynamic(event.userMessage, passive));
        if (text) out.userMessage = text;
    }
    return out;
}

/**
 * Runs a Button's `action.functionCall` as a user gesture (so openUrl may open its URL through ctx.openUrl).
 * False when the action has no functionCall.
 * @param {unknown} action
 * @param {A2uiEvalContext} ctx
 * @returns {boolean}
 */
export function runActionFunction(action, ctx) {
    const call = own(action, 'functionCall');
    if (!isPlainObject(call)) return false;
    evaluateDynamic(call, { ...ctx, userActivated: true });
    return true;
}
